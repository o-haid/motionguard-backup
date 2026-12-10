"""Private HTTPS service for SpinePose and durable video-analysis jobs."""
import hmac
import importlib.util
import json
import math
import os
from pathlib import Path
import shutil
import sqlite3
import ssl
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from tempfile import TemporaryDirectory
from threading import Event, Lock, Thread
import time
from urllib.request import Request, urlopen
from uuid import uuid4
from analysis_tls import prepare_certificate

token = os.environ['MG_INTERNAL_TOKEN']
data_dir = Path(os.environ.get('MG_DATA_DIR', 'data'))
data_dir.mkdir(parents=True, exist_ok=True)
path = data_dir / 'analysis.sqlite'

def connect():
    return sqlite3.connect(path, timeout=10)

with connect() as db:
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('''CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, request TEXT NOT NULL, status TEXT NOT NULL,
        result TEXT, error TEXT, progress REAL NOT NULL DEFAULT 0, created INTEGER NOT NULL
    )''')
    db.execute("UPDATE jobs SET status='queued', progress=0 WHERE status='running'")

worker_lock = Lock()
job_ready = Event()
spec = importlib.util.spec_from_file_location('camera_worker', Path(__file__).with_name('camera-worker.py'))
worker = None

def model():
    global worker
    if worker is None:
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        worker = module
    return worker

def state(job_id):
    with connect() as db:
        result = db.execute('SELECT status,result,error,progress FROM jobs WHERE id=?', (job_id,)).fetchone()
    if result is None:
        return None
    status, data, error, progress = result
    return dict(id=job_id, status=status, result=json.loads(data) if data and status == 'done' else None,
                error=error, progress=progress)

def cancelled(job_id):
    with connect() as db:
        return db.execute('SELECT status FROM jobs WHERE id=?', (job_id,)).fetchone()[0] == 'cancelled'

def open_recordings(config, folder):
    cameras = model()
    videos = []
    try:
        for index, address in enumerate(config['urls']):
            filename = Path(folder) / f"{index}.{config['extensions'][index]}"
            request = Request(address, headers={'X-MG-Internal': token})
            with urlopen(request, timeout=120) as source, filename.open('wb') as destination:
                shutil.copyfileobj(source, destination, length=1024*1024)
            if filename.suffix == '.webm':
                from imageio_ffmpeg import get_ffmpeg_exe
                indexed = filename.with_name(f'{index}-indexed.mkv')
                subprocess.run([get_ffmpeg_exe(),'-nostdin','-loglevel','error','-i',str(filename),
                                '-map','0:v:0','-c','copy',str(indexed)], check=True, timeout=180,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                filename = indexed
            video = cameras.cv2.VideoCapture(str(filename))
            videos.append(video)
            if not video.isOpened() or video.get(cameras.cv2.CAP_PROP_FPS) <= 0:
                raise ValueError('Відео не відкривається. Використайте MP4/H.264 або WebM.')
        return videos
    except Exception:
        for video in videos:
            video.release()
        raise

def scan_views(job_id, config, cameras, videos, sizes, output_sizes, durations, start_time):
    windows = config['viewWindows']
    if len(windows) != len(videos):
        raise ValueError('Розмітьте кожен запис окремо.')
    fps = 8
    length = sum(b-a for view in windows for a,b in view)
    if not 0 < length <= 1200:
        raise ValueError('Сумарна тривалість розмітки має бути до 20 хв.')
    total = sum(math.ceil((b-a)*fps) for view in windows for a,b in view)
    processed = 0
    tracks = []
    lift_reference = config.get('referenceDepth') is True
    for i, (video, marks) in enumerate(zip(videos, windows)):
        if any(not 0 <= a < b <= durations[i]+.02 for a,b in marks):
            raise ValueError('Позначки виходять за межі одного з відео.')
        samples = []
        for begin,end in marks:
            for tick in range(math.ceil((end-begin)*fps)):
                if cancelled(job_id):
                    return None
                if time.monotonic()-start_time > 3600:
                    raise ValueError('Час аналізу перевищив одну годину.')
                seconds = begin + tick/fps
                if seconds >= end:
                    break
                video.set(cameras.cv2.CAP_PROP_POS_MSEC,seconds*1000)
                ok,image = video.read()
                points = {}
                depth = {}
                evidence = {} if config.get('frameEvidence') is True else None
                if ok:
                    if output_sizes[i] != sizes[i]:
                        image = cameras.cv2.resize(image,tuple(output_sizes[i]))
                    with worker_lock:
                        if lift_reference:
                            points, depth = cameras.detections(image,lifting=True)
                        else:
                            points = cameras.detections(image,evidence=evidence)[0]
                sample = {'time':round(seconds,4),'points':points}
                if evidence is not None:
                    sample['frameEvidence'] = evidence
                if depth:
                    sample['approx3d'] = depth
                samples.append(sample)
                processed += 1
                if processed % 8 == 0:
                    with connect() as db:
                        db.execute('UPDATE jobs SET progress=? WHERE id=?',(min(.99,processed/total),job_id))
        tracks.append({'size':output_sizes[i],'samples':samples})
    return {'dimension':2,'views':tracks,'sizes':output_sizes,'model':'SpinePose v2 small'}

def scan(job_id, config, folder):
    start_time = time.monotonic()
    with worker_lock:
        cameras = model()
    cv2 = cameras.cv2
    if cancelled(job_id):
        return None
    videos = open_recordings(config, folder)
    try:
        durations = [v.get(cv2.CAP_PROP_FRAME_COUNT) / v.get(cv2.CAP_PROP_FPS) for v in videos]
        sizes = [[int(v.get(cv2.CAP_PROP_FRAME_WIDTH)),int(v.get(cv2.CAP_PROP_FRAME_HEIGHT))] for v in videos]
        input_limit = max(max(size) for size in sizes)
        if not 0 < input_limit <= 3840:
            raise ValueError('Роздільність відео має бути не більшою за 4K.')
        output_sizes = [[max(1,round(n*min(1,960/max(size)))) for n in size] for size in sizes]
        if 'viewWindows' in config:
            return scan_views(job_id,config,cameras,videos,sizes,output_sizes,durations,start_time)
        calibration = config.get('calibration')
        if len(videos) == 2:
            cameras.validate_calibration(calibration,output_sizes)
        offset = config.get('offset',0)
        windows = config['windows']
        length = sum(b-a for a,b in windows)
        if not 0 < length <= 600:
            raise ValueError('Розмічена тривалість має бути від 0 до 600 с.')
        if any(a < 0 or b > durations[0]+.02 or (len(videos)==2 and (a+offset < 0 or b+offset > durations[1]+.02))
               for a,b in windows):
            raise ValueError('Розмітка виходить за межі запису або спільного часу двох камер.')
        samples = []
        total = sum(math.ceil((b-a)*5) for a,b in windows)
        for begin,end in windows:
            for tick in range(math.ceil((end-begin)*5)):
                seconds = begin + tick/5
                if seconds >= end:
                    break
                if cancelled(job_id):
                    return None
                if time.monotonic()-start_time > 3600:
                    raise ValueError('Час аналізу перевищив одну годину.')
                images = []
                for i,video in enumerate(videos):
                    source_time = seconds + (offset if i else 0)
                    video.set(cv2.CAP_PROP_POS_MSEC,source_time*1000)
                    ok, image = video.read()
                    if not ok:
                        break
                    images.append(cv2.resize(image,tuple(output_sizes[i])) if output_sizes[i]!=sizes[i] else image)
                points = {}
                approx = {}
                evidence = [{} for _ in videos] if config.get('frameEvidence') is True else [None for _ in videos]
                if len(images) == len(videos):
                    with worker_lock:
                        if len(images) == 1:
                            planar, approx = cameras.detections(images[0],lifting=True,evidence=evidence[0])
                            poses = [planar]
                        else:
                            poses = [cameras.detections(image,evidence=sample)[0] for image,sample in zip(images,evidence)]
                    points = cameras.triangulate(*poses,calibration,output_sizes) if len(poses)==2 else poses[0]
                samples.append({'time':round(seconds,4),'points':points,
                                'poses':poses if len(images)==len(videos) else [],'approx3d':approx})
                if config.get('frameEvidence') is True:
                    samples[-1]['frameEvidence'] = evidence
                if len(samples) % 5 == 0:
                    with connect() as db:
                        db.execute('UPDATE jobs SET progress=? WHERE id=?',(min(.99,len(samples)/total),job_id))
        return {'dimension':3 if len(videos)==2 else 2,'samples':samples,
                'sizes':output_sizes,'model':'SpinePose v2 small'}
    finally:
        for video in videos:
            video.release()

def jobs():
    while True:
        with connect() as db:
            row = db.execute("SELECT id,request FROM jobs WHERE status='queued' ORDER BY created LIMIT 1").fetchone()
            if row:
                db.execute("UPDATE jobs SET status='running' WHERE id=? AND status='queued'",(row[0],))
        if not row:
            job_ready.wait(timeout=2)
            job_ready.clear()
            continue
        job_id, raw = row
        try:
            if cancelled(job_id):
                continue
            with TemporaryDirectory(prefix='motionguard-') as folder:
                result = scan(job_id,json.loads(raw),folder)
            if result is not None:
                with connect() as db:
                    db.execute("UPDATE jobs SET status='done',progress=1,result=? WHERE id=? AND status='running'",
                               (json.dumps(result,allow_nan=False),job_id))
        except Exception as exc:
            message = str(exc) if isinstance(exc,ValueError) else 'Помилка читання запису або запуску SpinePose.'
            print(f'Analysis job failed: {type(exc).__name__}',flush=True)
            with connect() as db:
                db.execute("UPDATE jobs SET status='failed',error=? WHERE id=? AND status='running'",(message,job_id))

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def json(self, code, body):
        encoded = json.dumps(body,allow_nan=False).translate(
            str.maketrans({'<':r'\u003c','>':r'\u003e','&':r'\u0026'})
        ).encode()
        self.send_response(code)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Length',str(len(encoded)))
        self.end_headers()
        try:
            self.wfile.write(encoded)
        except (BrokenPipeError,ConnectionResetError):
            pass

    def route(self):
        if self.path == '/health':
            return self.json(200,{'status':'ok','service':'analysis'})
        if not hmac.compare_digest(self.headers.get('X-MG-Internal',''),token):
            return self.json(403,{'message':'Недоступно.'})
        if self.path.startswith('/jobs/'):
            job_id = self.path.split('/')[-1]
            if self.command == 'DELETE':
                with connect() as db:
                    db.execute("UPDATE jobs SET status='cancelled',result=NULL WHERE id=? AND status IN ('queued','running')",(job_id,))
            result = state(job_id)
            return self.json(200 if result else 404,result or {'message':'Завдання не знайдено.'})
        if self.command != 'POST':
            return self.json(404,{'message':'Сторінку не знайдено.'})
        try:
            length = int(self.headers.get('Content-Length','0'))
            if not 0 < length <= 4*1024*1024:
                return self.json(413,{'message':'Завеликий запит.'})
            raw = self.rfile.read(length)
            payload = json.loads(raw)
            if self.path == '/jobs':
                job_id = payload.get('id') or str(uuid4())
                with connect() as db:
                    db.execute("INSERT OR IGNORE INTO jobs(id,request,status,created) VALUES (?,?,'queued',?)",
                               (job_id,raw.decode(),int(time.time())))
                job_ready.set()
                return self.json(202,{'id':job_id})
            if self.path == '/process':
                if not worker_lock.acquire(timeout=20):
                    return self.json(503,{'message':'Аналіз зайнятий. Спробуйте ще раз.'})
                try:
                    return self.json(200,{'ok':True,**model().handle(payload)})
                finally:
                    worker_lock.release()
        except ValueError as exc:
            return self.json(422,{'message':str(exc)})
        except Exception as exc:
            print(f'Analysis request failed: {type(exc).__name__}',flush=True)
            return self.json(503,{'message':'Не вдалося виконати аналіз. Перевірте Python та ваги SpinePose.'})
        return self.json(404,{'message':'Сторінку не знайдено.'})

    do_GET = route
    do_DELETE = route
    do_POST = route

if __name__ == '__main__':
    certificate, key = prepare_certificate()
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(certificate, key)
    Thread(target=jobs,daemon=True).start()
    server = ThreadingHTTPServer((os.environ.get('HOST','127.0.0.1'),int(os.environ.get('PORT','3014'))),Handler)
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    server.serve_forever()

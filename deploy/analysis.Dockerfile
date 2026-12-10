FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 ffmpeg openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server/camera-requirements.txt ./requirements.txt
RUN pip install --index-url https://download.pytorch.org/whl/cpu 'torch==2.7.1' && pip install -r requirements.txt
RUN useradd --create-home --uid 1000 motionguard && mkdir -p /app/data /app/analysis-trust /home/motionguard/.cache && chown -R motionguard:motionguard /app/data /app/analysis-trust /home/motionguard/.cache
COPY server/analysis-service.py server/analysis_tls.py server/camera-worker.py server/camera_geometry.py ./
USER motionguard
CMD ["python","analysis-service.py"]

"""Prepare a certificate dedicated to the internal analysis service."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


def openssl_request(*args):
    result = subprocess.run(
        ['openssl', 'req', '-config', os.devnull, *args],
        capture_output=True, text=True,
    )
    if result.returncode:
        raise RuntimeError(f'Could not create analysis TLS credentials: {result.stderr.strip()}')


def prepare_certificate():
    ca = Path(os.environ['MG_ANALYSIS_TLS_CERT'])
    key = Path(os.environ['MG_ANALYSIS_TLS_KEY'])
    certificate = key.with_suffix('.server.pem')
    ca.parent.mkdir(parents=True, exist_ok=True)
    key.parent.mkdir(parents=True, exist_ok=True)
    if not all(file.is_file() for file in (ca, certificate, key)):
        with TemporaryDirectory() as directory:
            ca_key = str(Path(directory) / 'ca.key')
            openssl_request(
                '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650',
                '-subj', '/CN=MotionGuard Analysis CA',
                '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
                '-addext', 'keyUsage=critical,keyCertSign',
                '-addext', 'subjectKeyIdentifier=hash',
                '-keyout', ca_key, '-out', str(ca),
            )
            openssl_request(
                '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650',
                '-CA', str(ca), '-CAkey', ca_key, '-subj', '/CN=analysis',
                '-addext', 'basicConstraints=critical,CA:FALSE',
                '-addext', 'keyUsage=critical,digitalSignature,keyEncipherment',
                '-addext', 'extendedKeyUsage=serverAuth',
                '-addext', 'authorityKeyIdentifier=keyid',
                '-addext', 'subjectAltName=DNS:analysis,DNS:localhost,IP:127.0.0.1',
                '-keyout', str(key), '-out', str(certificate),
            )
    return certificate, key


if __name__ == '__main__':
    prepare_certificate()

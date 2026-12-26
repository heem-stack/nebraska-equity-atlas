"""Shared source cache (machine-efficiency-protocol rule 3): C:/Users/meeha/gate-scratch/source-cache/<source>/<year>/<name>.
shared_get checks the shared cache, then this topic's raw cache, then downloads (dd_common.get_bytes: <= 4 req/s, honest UA, no retry with another identity)
and publishes the file atomically (temp + rename). Only the downloader writes."""
import os, shutil, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bcommon as b  # noqa: E402
d = b.d
ROOT = r'C:\Users\meeha\gate-scratch\source-cache'


def path_for(source, year, name):
    return os.path.join(ROOT, source, str(year), name)


def shared_get(source, year, name, url, headers=None):
    p = path_for(source, year, name)
    if os.path.exists(p):
        return open(p, 'rb').read()
    body = d.get_bytes(url, cache_name=f'shared/{source}_{year}_{name}', timeout=600)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + '.tmp%d' % os.getpid()
    open(tmp, 'wb').write(body)
    for i in range(5):
        try:
            os.replace(tmp, p)
            break
        except PermissionError:
            time.sleep(2)
    return body

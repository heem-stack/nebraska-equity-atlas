"""In-process secret handling for the workforce pulls (BLS_API_KEY, DOL_API_KEY).

Rules (stat-accuracy-charter): a key value is read from .env.local only, held in memory only, never printed, logged, cached,
written to a report or put in a file name. Presence is checked by variable NAME. Every string that could reach a log, an
exception or a cache file goes through redact() first. Nothing here searches for keys anywhere except the project's .env.local
and the process environment.
"""
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ENV_LOCAL = ROOT / ".env.local"
_SECRETS = set()
_LOADED = False

_PARAM_RE = re.compile(r"(?i)((?:registrationkey|x-api-key|api[_-]?key|apikey|key)\s*[=:]\s*\"?)([^&\s\"',;]+)")


def _load():
    global _LOADED
    if _LOADED:
        return
    _LOADED = True
    if ENV_LOCAL.exists():
        for line in ENV_LOCAL.read_text(encoding="utf-8-sig").splitlines():
            m = re.match(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$", line)
            if not m:
                continue
            name, val = m.group(1), m.group(2)
            if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
                val = val[1:-1]
            if name in ("BLS_API_KEY", "DOL_API_KEY", "CENSUS_API_KEY", "DATA_GOV_API_KEY") and val and name not in os.environ:
                os.environ[name] = val
    for name in ("BLS_API_KEY", "DOL_API_KEY", "CENSUS_API_KEY", "DATA_GOV_API_KEY"):
        v = os.environ.get(name, "")
        if len(v) >= 6:
            _SECRETS.add(v)


def have_key(name):
    """True when the variable NAME is set to a non-empty value after loading .env.local. Never returns or prints the value."""
    _load()
    return bool(os.environ.get(name, "").strip())


def get_key(name):
    """The key value, for building a request only. Callers must not print, log or store it."""
    _load()
    v = os.environ.get(name, "").strip()
    if not v:
        raise MissingKey(name)
    return v


class MissingKey(RuntimeError):
    def __init__(self, name):
        super().__init__(f"{name} is not set (checked .env.local and the process environment by name only)")
        self.name = name


def redact(text):
    """Remove known key values and key= / registrationkey / X-API-KEY parameters from any text."""
    _load()
    s = str(text)
    for v in _SECRETS:
        s = s.replace(v, "[REDACTED]")
    return _PARAM_RE.sub(lambda m: m.group(1) + "[REDACTED]", s)


def redact_obj(o):
    """redact() applied to every string inside a JSON-like object (used before caching or logging a response)."""
    if isinstance(o, str):
        return redact(o)
    if isinstance(o, list):
        return [redact_obj(x) for x in o]
    if isinstance(o, dict):
        return {redact(k): redact_obj(v) for k, v in o.items()}
    return o


def safe_url(url):
    """A URL that is safe to log or hash: any key parameter value removed."""
    return redact(url)

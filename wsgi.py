"""Production WSGI entrypoint for Gunicorn (Render Free, VPS, or container hosts)."""

from sounder import create_app

app = create_app()

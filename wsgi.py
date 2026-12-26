"""Production WSGI entrypoint for Gunicorn (Render, Koyeb, Railway, VPS)."""

from sounder import create_app

app = create_app()

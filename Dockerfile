FROM python:3.13-slim AS extension
WORKDIR /src
COPY extension/ extension/
RUN python -c "import shutil; shutil.make_archive('/extension', 'zip', 'extension')"

FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 EXTENSION_ZIP=/app/extension.zip
WORKDIR /app
COPY server/ /app/server/
RUN pip install --no-cache-dir /app/server && rm -rf /app/server
COPY --from=extension /extension.zip /app/extension.zip
USER 65534:65534
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:3000/healthz', timeout=2)"
CMD ["afterlife-tiktok"]

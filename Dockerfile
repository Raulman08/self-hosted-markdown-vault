# Atlas - solo biblioteca estándar, sin dependencias
FROM python:3.12-alpine
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY app ./app
COPY static ./static
USER 1000:1000
CMD ["python", "-u", "-m", "app.servidor"]

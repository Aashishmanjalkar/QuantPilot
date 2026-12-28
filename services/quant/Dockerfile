FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY pyproject.toml ./
COPY src ./src
RUN pip install .
COPY fixtures ./fixtures
ENV QUANT_FIXTURE_DIR=/app/fixtures/bars
# /data: the price cache, a volume in compose.yaml.
RUN useradd --create-home app && mkdir /data && chown app /data
USER app
EXPOSE 8000
CMD ["uvicorn", "quant.main:app", "--host", "0.0.0.0", "--port", "8000"]

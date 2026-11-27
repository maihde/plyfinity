FROM python:3.12-slim AS build
WORKDIR /build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git \
 && rm -rf /var/lib/apt/lists/*
COPY BOXES_REVISION requirements.txt ./
COPY patches patches
RUN git init /build/boxes \
 && git -C /build/boxes fetch --depth=1 https://github.com/florianfesti/boxes.git "$(cat BOXES_REVISION)" \
 && git -C /build/boxes checkout --detach FETCH_HEAD \
 && git -C /build/boxes apply /build/patches/*.patch \
 && python -m venv /opt/venv \
 && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt /build/boxes

FROM python:3.12-slim
ENV PATH="/opt/venv/bin:${PATH}" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8080 XDG_CACHE_HOME=/tmp
WORKDIR /engine
COPY --from=build /opt/venv /opt/venv
COPY --from=build /build/boxes/LICENSE.txt THIRD_PARTY_BOXES_LICENSE
COPY BOXES_REVISION LICENSE requirements.txt ./
COPY contract contract
COPY patches patches
COPY plyengine plyengine
USER 65532:65532
CMD ["sh", "-c", "exec uvicorn plyengine.server:app --host 0.0.0.0 --port ${PORT}"]

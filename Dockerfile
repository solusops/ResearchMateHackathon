FROM node:20-bookworm

WORKDIR /app

ENV PYTHONUNBUFFERED=1
ENV PIP_NO_CACHE_DIR=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      build-essential \
      curl \
      python3 \
      python3-pip \
      python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --break-system-packages --no-cache-dir uv

COPY package.json package-lock.json .npmrc ./
COPY frontend/package.json ./frontend/package.json
COPY backend/pyproject.toml backend/uv.lock ./backend/

RUN npm ci --ignore-scripts

COPY backend ./backend
RUN uv sync --directory backend

COPY . .

EXPOSE 5173 8765

CMD ["npm", "run", "dev:docker"]

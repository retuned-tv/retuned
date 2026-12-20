# tv-transcoder

Turns HDHomeRun tuner streams into low-latency HLS the [re]tuned TV app can play, and records programmes for the hub.

```
HDHR_URL=http://<your-hdhomerun>:5004 docker compose up -d --build
```

Then set `TRANSCODER_URL=http://<this-host>:8888` in the hub's `.env`. Needs an NVIDIA GPU for `h264_nvenc` (or remove the GPU lines in `docker-compose.yml` to use the CPU). Segments live in RAM (tmpfs).

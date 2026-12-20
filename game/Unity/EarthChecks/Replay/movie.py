"""Encode the camera readback at wall-clock cadence, holding any missing slots."""
from pathlib import Path
import subprocess
import sys

folder, output, ffmpeg = sys.argv[1:]
frames = {int(p.stem): p for p in Path(folder).glob("*.jpg")}
if 0 not in frames or max(frames) < 505:
    raise ValueError("Incomplete camera readback")
held = 0
with subprocess.Popen([ffmpeg, "-loglevel", "error", "-n", "-f", "image2pipe",
                       "-framerate", "30", "-c:v", "mjpeg", "-i", "pipe:0",
                       "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "16",
                       "-movflags", "+faststart", output], stdin=subprocess.PIPE) as enc:
    for slot in range(510):
        if slot in frames:
            data = frames[slot].read_bytes()
        else:
            held += 1
        enc.stdin.write(data)
    enc.stdin.close()
    if enc.wait():
        raise RuntimeError("Video encoding failed")
print(f"510 output slots, {held} held from preceding readbacks")

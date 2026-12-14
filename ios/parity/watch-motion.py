"""Run with the directory of 40/46-turn.mp4 and 40/46-rise.mp4 demo captures.

A page turn must carry Atlas out and back. Opening chat must bring the
microphone in gradually, then remove it gradually after More closes.
"""
import subprocess
import sys
from pathlib import Path


def signal(video, turn):
    # Blue minus green isolates Atlas from Scout. Blue minus red in the
    # bottom centre isolates the purple microphone from the white controls.
    crop = "80:80:0:0" if turn else "32:40:24:56"
    filters = f"scale=80:96,crop={crop},setpts=N/FRAME_RATE/TB"
    command = [
        "ffmpeg", "-loglevel", "error", "-i", str(video), "-vf", filters,
        "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
    ]
    pixels = subprocess.check_output(command)
    size = 3 * (6400 if turn else 1280)
    values = []
    channel = 1 if turn else 0
    for offset in range(0, len(pixels), size):
        frame = pixels[offset:offset + size]
        values.append(sum(max(0, blue - other - 20)
                          for other, blue in zip(frame[channel::3], frame[2::3])))
    peak = max(values, default=0)
    return [value / peak for value in values] if peak else []


def check(video, turn):
    values = signal(video, turn)
    # Skip launch and the sheet in the middle. A single frame moving even
    # half the colour range catches the original cuts at both resolutions.
    passed = True
    for direction, frames in [("open", values), ("return", values[::-1])]:
        try:
            if turn:
                start = next(i for i, v in enumerate(frames) if v > 0.8)
                end = next(i for i in range(start, len(frames)) if frames[i] < 0.08)
            else:
                start = next(i for i, v in enumerate(frames) if v > 0.1) - 1
                end = next(i for i in range(start + 1, len(frames)) if frames[i] > 0.9)
            jump = max(abs(frames[i + 1] - frames[i]) for i in range(start, end))
            print(video.name, direction, f"largest frame change {jump:.1%}")
            passed &= start >= 0 and jump < 0.5
        except (StopIteration, ValueError):
            print(video.name, direction, "missing transition")
            passed = False
    return passed


if __name__ == "__main__":
    results = [check(Path(sys.argv[1]) / f"{size}-{scene}.mp4", scene == "turn")
               for size in (40, 46) for scene in ("turn", "rise")]
    sys.exit(not all(results))

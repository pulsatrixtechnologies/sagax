"""Wait for the app's destination marker, then two equal simulator frames."""
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def capture(output, ready, frame, *, clock=time.monotonic, pause=lambda: time.sleep(0.25), start=None):
    start = clock() if start is None else start
    deadline = start + 40
    output.unlink(missing_ok=True)
    previous = None
    while clock() < deadline:
        if ready():
            remaining = deadline - clock()
            if remaining <= 0:
                break
            current = frame(remaining)
            if current and previous == current and clock() < deadline:
                output.write_bytes(current)
                return
            previous = current
        else:
            previous = None
        pause()
    raise TimeoutError(f"{output.name}: destination missing or unstable after 40s")


if __name__ == "__main__":
    device, container, screen, filename, started = sys.argv[1:]
    marker = Path(container) / "tmp" / "parity-ready"
    start = float(started)
    expected = "parity." + screen

    def ready():
        if not marker.is_file():
            return False
        return marker.read_text() == expected

    def frame(timeout):
        with tempfile.TemporaryDirectory() as temp:
            png = Path(temp) / "frame.png"
            subprocess.run(
                ["xcrun", "simctl", "io", device, "screenshot", "--type=png", str(png)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=timeout
            )
            return png.read_bytes()

    try:
        capture(Path(filename), ready, frame, start=start)
        print(f"{screen}: stable {time.monotonic() - start:.2f}s after launch")
    finally:
        for stage in ("overlay", "uncovered", "destination"):
            stamp = marker.with_name("parity-" + stage)
            if stamp.exists():
                print(f"{screen}: {stage} {float(stamp.read_text()) - start:.2f}s after launch")

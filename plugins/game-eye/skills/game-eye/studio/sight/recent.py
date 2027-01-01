"""Map only the file descriptor inherited from Game Eye. No file paths on stdin."""
import base64
import mmap
import sys

with mmap.mmap(3, 0, access=mmap.ACCESS_WRITE) as ring:
    print("ready", flush=True)
    for line in sys.stdin.buffer:
        op, start, arg = line.split()
        offset = int(start)
        if op == b"r":
            data = ring[offset:offset + int(arg)]
            print(base64.b64encode(data).decode("ascii"), flush=True)
        elif op == b"w":
            data = base64.b64decode(arg, validate=True)
            ring[offset:offset + len(data)] = data
            print("ok", flush=True)
        else:
            raise ValueError("Invalid ring operation")
    ring.flush()

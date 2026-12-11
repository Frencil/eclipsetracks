import sys

from .cli import main

# Guarded: generation runs in worker processes, which import this module again
if __name__ == "__main__":
    sys.exit(main())

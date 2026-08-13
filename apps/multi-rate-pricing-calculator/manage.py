#!/usr/bin/env python
"""Django's command-line entry point."""

import os
import sys


def main() -> None:
    """Load the project settings and run the requested management command."""
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

    try:
        from django.core.management import execute_from_command_line
    except ImportError as error:
        raise ImportError(
            "Django is not installed. Run `uv sync --dev` before using manage.py."
        ) from error

    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()

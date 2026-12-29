"""The record validators, generated; do not edit by hand.

`generated/seal.py` (from `schemas/seal.jtd.json`) validates a
sealed-folder record; `generated/run.py` (from `schemas/run.jtd.json`)
validates a run record. This barrel re-exports the two entry points:

    from generated import validate_seal, validate_run

Each takes a parsed value and returns a list of error objects, empty when
the record is valid. Standard library only.
"""

from .run import validate_run
from .seal import validate_seal

__all__ = ["validate_seal", "validate_run"]

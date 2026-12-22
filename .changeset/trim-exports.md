---
'faultline': minor
---

Remove exports that were never documented: `combinedError`, `getBoundaryMeta`, `getFactoryMeta`, `getGroupMeta`, `isSerializedAppError`, `isSerializedCause`, the two `SERIALIZED_…_FORMAT_VERSION` constants, `boundary.definition` and their types. Use `all()` to combine errors, and `deserializeError` to check serialized input.

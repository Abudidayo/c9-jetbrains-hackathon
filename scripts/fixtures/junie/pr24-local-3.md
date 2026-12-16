- **P2** [feed.py:114](service/scouter/feed.py:114) - A reversal drops an independent change to the same ability: a combined refund and spend reports 2 charges instead of 1.
- **P2** [feed.py:144](service/scouter/feed.py:144) - An intervening absolute charge update is not rebased without a delta; reversing the earlier cast can leave 0 charges instead of 1.

The empty-inventory test covers both sources. The reversal tests miss these cases.

Merge after fixes

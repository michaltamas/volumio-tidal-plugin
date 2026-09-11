---
name: Bug report
about: Something does not work as described
title: ''
labels: bug
assignees: ''
---

**What happened**

**What you expected**

**Steps to reproduce**
1.
2.
3.

**Environment**
- Volumio version:
- Device (Raspberry Pi 4, x86, …):
- Plugin version:
- Tidal subscription tier:
- Quality setting (HiRes FLAC / AAC 320):

**Log**

Enable *Debug logging* in the plugin settings, reproduce the problem, then attach the output of:

```
sudo journalctl -u volumio --since '5 min ago' --no-pager | grep -i tidal
```

Remove anything that looks like a token before posting.

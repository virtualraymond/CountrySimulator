# Orchestral samples: how ui/audio/samples/ was made

Source: VSCO 2 Community Edition (CC0), https://github.com/sgossner/VSCO-2-CE. Only 163 files (295 MB) are downloaded, never the whole 2.3 GB repository.

1. Save the repository tree: `curl -s "https://api.github.com/repos/sgossner/VSCO-2-CE/git/trees/master?recursive=1" -o tree.json`
2. `python select.py`: the folders and dynamic layers used per instrument (writes selection.json).
3. `python fetch.py`: downloads them into raw/<instrument>/.
4. `python process.py <game>/ui/audio/samples`: mono, trimmed, one octave convention per instrument (majority vote of detected pitch), crossfaded sustain loops, levels evened out, Ogg Vorbis, manifest.json. Needs numpy and soundfile.

Run in a scratch folder, not in the game. Result: about 7 MB.

// The Ledger of Nations score: original pieces in a 19th-century romantic orchestral style
// (piano, strings, horns, woodwinds, harp, timpani). Written in scale degrees over chord rows;
// see score.js for the notation. mood: peace | grand | quiet | tension.

const pad = (inst, center, vel = 0.5, voices = 4) => ({ kind: 'pad', inst, center, vel, voices });
const line = (inst, center, vel = 0.5) => ({ kind: 'line', inst, center, vel });
const mel = (inst, oct = 0, vel = 0.75, lineName = 'melody') => ({ kind: 'melody', inst, oct, vel, line: lineName });
const bass = (inst, center, pattern, vel = 0.6, octave = false) => ({ kind: 'bass', inst, center, pattern, vel, octave });
const arp = (inst, center, seq, step, vel = 0.45, extra = {}) => ({ kind: 'arp', inst, center, seq, step, vel, ...extra });
const chords = (inst, center, pattern, vel = 0.45, voices = 3) => ({ kind: 'chords', inst, center, pattern, vel, voices });
const timp = (beats = [0], every = 1, vel = 0.6, roll = false) => ({ kind: 'timp', inst: 'timpani', beats, every, vel, roll });

export const PIECES = [
  {
    id: 'dawn', title: 'Dawn over Aurelith', mood: 'grand', tonic: 62, mode: 'major', tempo: 84, beats: 3,
    sections: {
      A: {
        chords: 'I | I | IV | I | vi | IV | ii | V | I | iii | IV | I | vi | ii | V7 | I',
        melody: "3:2 4:.5 3:.5 | 2 1 5, | 6, 1 4 | 3:3 | 3:1.5 4:.5 5 | 6:2 5 | 4 3 2 | 2:3 | 3:2 4:.5 3:.5 | 5 3 7, | 1':1.5 7:.5 6 | 5:3 | 6 5 3 | 4 6 2' | 1' 7 2' | 1':3",
      },
      B: {
        chords: 'vi | iii | IV | I | ii | II7 | V | V7',
        melody: "6 7 1' | 7:2 5 | 6:1.5 5:.5 4 | 3:2 1 | 2 4 6 | #5 6 2' | 1':2 7 | 5:3",
      },
      End: { chords: 'I | I', melody: '1:3 | r:3' },
    },
    layers: {
      lh: arp('piano', 43, [0, 1, 2, 3, 4, 3], 0.5, 0.4, { voicing: 'spread', pedal: true }),
      pad: pad('violas', 62, 0.42),
      padLo: pad('violas', 58, 0.3),
      celloB: bass('celli', 43, [[0, 3]], 0.5),
      waltzB: bass('basses', 40, [[0, 1]], 0.62),
      waltzC: chords('violas', 64, [[1, 0.8], [2, 0.8]], 0.4),
      harp: arp('harp', 72, [0, 1, 2, 3, 2, 1], 0.5, 0.35),
      horns: line('horns', 57, 0.42),
      timp: timp([0], 4, 0.5),
      roll: timp([0], 99, 0.55, true),
      tbn: pad('trombone', 50, 0.3, 3),
    },
    form: [
      { s: 'A', bars: [0, 8], dyn: 0.45, from: 0.25, layers: ['padLo', 'lh'] },
      { s: 'A', dyn: 0.6, layers: [mel('piano', 0, 0.8), 'lh', 'padLo', 'celloB'] },
      { s: 'A', dyn: 0.62, layers: [mel('celli', -1, 0.75), 'lh', 'pad'] },
      { s: 'B', dyn: 0.72, from: 0.6, layers: [mel('violins', 1, 0.75), 'horns', 'harp', 'celloB', 'padLo', 'roll'] },
      { s: 'A', dyn: 0.95, layers: [mel('violins', 1, 0.8), mel('celli', 0, 0.55), mel('flute', 1, 0.4), 'horns', 'tbn', 'waltzB', 'waltzC', 'harp', 'timp'] },
      { s: 'B', dyn: 0.7, layers: [mel('clarinet', 0, 0.7), 'pad', 'lh'] },
      { s: 'A', bars: [8, 16], dyn: 0.45, from: 0.6, rit: 0.35, layers: [mel('piano', 0, 0.8), 'lh', 'padLo'] },
      { s: 'End', dyn: 0.38, rit: 0.4, layers: [mel('piano', 0, 0.7), 'lh', 'padLo'] },
    ],
  },
  {
    id: 'counting', title: 'The Counting House', mood: 'quiet', tonic: 57, mode: 'minor', tempo: 66, beats: 4,
    sections: {
      A: {
        chords: 'i | VI | III | VII | iv | i | iv | V',
        melody: "5:1.5 3:.5 1 3 | 1:2 7, 6, | 5, 7, 1:.5 3:1.5 | 2:3 7, | 1 4 6 5 | 3:3 r | 4 6 1' 6 | #7,:1 2 5:2",
      },
      B: {
        chords: 'VI | VII | III | VI | iv | VII | III | V',
        melody: "1':2 6 1' | 2':2 7 2' | 3':3 2':.5 1':.5 | 1':2 6:2 | 4:1.5 5:.5 6 1' | 7:2 2':2 | 1' 7 5 3 | 2 #7, 5:2",
      },
      End: { chords: 'i | i', melody: '1:4 | r:4' },
    },
    layers: {
      lh: arp('piano', 45, [0, 1, 2, 3, 4, 3, 2, 1], 0.5, 0.36, { voicing: 'spread', pedal: true }),
      pad: pad('violas', 60, 0.28),
      cello: line('celli', 50, 0.4),
      bassL: bass('basses', 40, [[0, 4]], 0.3),
    },
    form: [
      { s: 'A', dyn: 0.5, from: 0.35, layers: [mel('piano', 1, 0.8), 'lh', 'pad'] },
      { s: 'A', dyn: 0.58, layers: [mel('piano', 1, 0.8), 'lh', 'cello'] },
      { s: 'B', dyn: 0.68, layers: [mel('violins', 1, 0.7), 'lh', 'pad', 'bassL'] },
      { s: 'A', dyn: 0.55, layers: [mel('piano', 1, 0.8), mel('celesta', 2, 0.22), 'lh', 'pad'] },
      { s: 'B', dyn: 0.5, rit: 0.3, layers: [mel('piano', 1, 0.75), 'lh', 'cello'] },
      { s: 'End', dyn: 0.35, rit: 0.4, layers: [mel('piano', 1, 0.7), 'lh', 'pad'] },
    ],
  },
  {
    id: 'iron', title: 'Smoke and Iron', mood: 'grand', tonic: 60, mode: 'minor', tempo: 100, beats: 4,
    sections: {
      A: {
        chords: 'i | i | VI | VI | iv | iv | V | V',
        melody: "5,:1.5 1:.5 2 3 | 5:3 4:.5 3:.5 | 3:2 1 6, | 1:4 | 6, 1 4 6 | 6:2 4:2 | 2:2 #7, 2 | 5,:4",
      },
      B: {
        chords: 'VI | VII | i | i | VI | VII | V | V',
        melody: "3':2 1':2 | 2':2 7 2' | 1':3 7:.5 6:.5 | 5:4 | 6 1' 3':2 | 4':2 2':2 | #7:2 2':2 | 5:4",
      },
      End: { chords: 'i | i', melody: '1:4 | r:4' },
    },
    layers: {
      ost: arp('celli', 48, [0, 0, 2, 0, 1, 0, 2, 1], 0.5, 0.42, { len: 0.45 }),
      pulse: bass('basses', 38, [[0, 0.5], [1.5, 0.5], [2, 0.5], [3.5, 0.5]], 0.55),
      pad: pad('violas', 55, 0.32),
      hi: line('violins', 72, 0.35),
      horns: line('horns', 58, 0.45),
      choir: pad('choir', 64, 0.35),
      timp: timp([0], 2, 0.6),
      timpR: timp([0, 2], 1, 0.6, true),
    },
    form: [
      { s: 'A', dyn: 0.5, from: 0.3, layers: ['ost', 'pulse', 'pad'] },
      { s: 'A', dyn: 0.7, layers: [mel('horns', -1, 0.8), 'ost', 'pulse', 'pad', 'timp'] },
      { s: 'A', dyn: 0.8, layers: [mel('horns', -1, 0.85), mel('trombone', -1, 0.45), 'hi', 'ost', 'pulse', 'timp'] },
      { s: 'B', dyn: 0.85, layers: [mel('violins', 0, 0.8), 'horns', 'ost', 'pulse', 'timp'] },
      { s: 'B', dyn: 1, layers: [mel('violins', 0, 0.85), mel('violins', 1, 0.45), mel('trombone', -1, 0.5), mel('flute', 1, 0.35), 'horns', 'choir', 'ost', 'pulse', 'timp'] },
      { s: 'A', dyn: 0.9, layers: [mel('brass', 0, 0.75), 'horns', 'ost', 'pulse', 'timpR'] },
      { s: 'A', bars: [0, 4], dyn: 0.45, from: 0.7, layers: ['ost', 'pad'] },
      { s: 'End', dyn: 0.45, rit: 0.35, layers: [mel('horns', -1, 0.7), 'pad', bass('basses', 38, [[0, 4]], 0.5), timp([0], 1, 0.5)] },
    ],
  },
  {
    id: 'wheat', title: 'Wheat and Rivers', mood: 'peace', tonic: 65, mode: 'major', tempo: 168, beats: 6,
    sections: {
      A: {
        chords: 'I | IV | I | V | vi | IV | V | I',
        melody: "5,:2 1 3:2 1 | 4:2 6 1':3 | 7 6 5 3:3 | 2:2 3 2:3 | 3:2 4 6:3 | 4:2 6 1':2 6 | 5:3 2:2 7, | 1:6",
      },
      B: {
        chords: 'ii | V | I | vi | ii | IV | V | V7',
        melody: "6:2 5 4:3 | 5:2 3 2:3 | 1':3 7 6:2 | 6:2 5 3:3 | 2:2 4 6:3 | 1':3 6:3 | 5:2 7 2':3 | 7:3 5:3",
      },
      End: { chords: 'I | I', melody: '1:6 | r:6' },
    },
    layers: {
      harp: arp('harp', 64, [0, 1, 2, 3, 2, 1], 1, 0.4),
      pad: pad('violas', 60, 0.3),
      cello: bass('celli', 41, [[0, 3], [3, 3]], 0.45),
      pizz: bass('pizz', 41, [[0, 1], [3, 1]], 0.55),
      horns: line('horns', 58, 0.35),
      vln: line('violins', 74, 0.3),
      flt: line('flute', 81, 0.3),
      clar: line('clarinet', 62, 0.35),
    },
    form: [
      { s: 'A', dyn: 0.45, from: 0.25, layers: ['harp', 'pad'] },
      { s: 'A', dyn: 0.6, layers: [mel('flute', 1, 0.7), 'harp', 'pad', 'pizz'] },
      { s: 'B', dyn: 0.65, layers: [mel('clarinet', 0, 0.75), 'harp', 'cello', 'horns'] },
      { s: 'A', dyn: 0.72, layers: [mel('oboe', 0, 0.7), 'vln', 'harp', 'cello'] },
      { s: 'B', dyn: 0.8, layers: [mel('violins', 1, 0.75), 'flt', 'pad', 'cello', 'harp'] },
      { s: 'A', dyn: 0.7, layers: [mel('flute', 1, 0.7), 'clar', 'harp', 'pizz'] },
      { s: 'A', dyn: 0.5, from: 0.65, rit: 0.3, layers: [mel('flute', 1, 0.65), 'harp', 'pad'] },
      { s: 'End', dyn: 0.4, rit: 0.4, layers: [mel('flute', 1, 0.6), 'harp', 'pad'] },
    ],
  },
  {
    id: 'waltz', title: 'The Assembly Waltz', mood: 'peace', tonic: 58, mode: 'major', tempo: 152, beats: 3,
    sections: {
      A: {
        chords: 'I | I | V7 | V7 | V7 | V7 | I | I | I | I | IV | IV | I | V7 | I | I',
        melody: "5, 1 3 | 5:3 | 4 3 4 | 7, 2 4 | 5:2 4 | 2:3 | 3 2 3 | 1:3 | 5, 1 3 | 1':3 | 6 5 4 | 1':2 6 | 5 3 1 | 2 4 7, | 1:3 | r:3",
      },
      B: {
        chords: 'vi | vi | ii | ii | V | V7 | I | I',
        melody: '6:2 3 | 4 3 2 | 2 4 6 | 6:3 | 7 6 5 | 4 2 7, | 1 3 5 | 1\':3',
      },
      End: { chords: 'I | I', melody: "1':3 | r:3" },
    },
    layers: {
      wB: bass('basses', 41, [[0, 1]], 0.6),
      wC: chords('violas', 62, [[1, 0.7], [2, 0.7]], 0.36),
      pB: bass('pizz', 41, [[0, 1]], 0.6),
      pC: chords('pizz', 62, [[1, 0.5], [2, 0.5]], 0.38),
      hC: chords('horns', 60, [[1, 0.7], [2, 0.7]], 0.32),
      pad: pad('violas', 62, 0.3),
      timp: timp([0], 4, 0.45),
    },
    form: [
      { s: 'A', bars: [0, 8], dyn: 0.5, from: 0.3, layers: ['wB', 'wC'] },
      { s: 'A', dyn: 0.62, layers: [mel('violins', 1, 0.75), 'wB', 'wC'] },
      { s: 'A', dyn: 0.75, layers: [mel('violins', 1, 0.75), mel('flute', 2, 0.35), 'wB', 'hC'] },
      { s: 'B', dyn: 0.6, layers: [mel('clarinet', 1, 0.75), 'pB', 'pC'] },
      { s: 'B', dyn: 0.7, layers: [mel('violins', 1, 0.75), 'wB', 'wC'] },
      { s: 'A', dyn: 0.55, layers: [mel('piano', 1, 0.75), 'pB', 'pC'] },
      { s: 'B', dyn: 0.75, from: 0.6, layers: [mel('oboe', 1, 0.7), 'wB', 'wC', 'pad'] },
      { s: 'A', dyn: 0.95, layers: [mel('violins', 1, 0.8), mel('flute', 2, 0.4), 'wB', 'wC', 'hC', 'timp'] },
      { s: 'End', dyn: 0.6, rit: 0.4, layers: [mel('violins', 1, 0.7), 'wB', 'pad', timp([0], 1, 0.4)] },
    ],
  },
  {
    id: 'elegy', title: 'Elegy for the Fields', mood: 'quiet', tonic: 64, mode: 'minor', tempo: 56, beats: 4,
    sections: {
      A: {
        chords: 'i | iv | VII | III | VI | iv | V | i',
        melody: "5,:2 1 3 | 4:2 3 1 | 2:1.5 1:.5 7,:2 | 3:2 5:2 | 6:2 5 3 | 4 6 1' 6 | 5:2 #7 2' | 1':4",
      },
      B: {
        chords: 'VI | VII | iv | i | VI | III | iv | V',
        melody: "3':2 2' 1' | 2':2 7 6 | 1':3 7:.5 6:.5 | 5:4 | 6 5 6 1' | 7:2 5:2 | 4 6 1':2 | #7:2 2':2",
      },
      End: { chords: 'i | i', melody: '1:4 | r:4' },
    },
    layers: {
      pad: pad('violas', 60, 0.34),
      padLo: pad('violas', 56, 0.3),
      bassL: bass('basses', 40, [[0, 4]], 0.45),
      cello: line('celli', 50, 0.4),
      viola: line('violas', 62, 0.35),
      horns: line('horns', 55, 0.25),
    },
    form: [
      { s: 'A', dyn: 0.45, from: 0.25, layers: [mel('celli', -1, 0.75), 'pad', 'bassL'] },
      { s: 'A', dyn: 0.6, layers: [mel('violins', 0, 0.75), 'cello', 'pad', 'bassL'] },
      { s: 'B', dyn: 0.75, layers: [mel('violins', 0, 0.8), mel('celli', -1, 0.5), 'viola', 'padLo', 'bassL', 'horns'] },
      { s: 'A', dyn: 0.5, rit: 0.25, layers: [mel('clarinet', 0, 0.75), 'pad', 'bassL'] },
      { s: 'End', dyn: 0.35, rit: 0.4, layers: [mel('violins', 0, 0.65), 'pad', 'bassL'] },
    ],
  },
  {
    id: 'banners', title: 'Banners on the Frontier', mood: 'tension', tonic: 62, mode: 'minor', tempo: 96, beats: 4,
    sections: {
      A: {
        chords: 'i | i | VI | VII | iv | i | V | V',
        melody: '5,:1.5 1:.5 3:2 | 2 1 5,:2 | 6,:1.5 1:.5 3:2 | 7,:2 2 4 | 4:3 3:.5 2:.5 | 1:4 | #7,:2 2 5 | 5,:4',
      },
      B: {
        chords: 'VI | iv | i | V | VI | VII | V | V',
        melody: "6:2 5 4 | 4:2 6 1' | 1':2 6 5 | #7:2 5:2 | 6 1' 3':2 | 2':2 7:2 | #7:2 2':2 | 5:4",
      },
      End: { chords: 'i | i', melody: '1:4 | r:4' },
    },
    layers: {
      ost: arp('celli', 50, [0, 1, 0, 2, 0, 1, 0, 2], 0.5, 0.42, { len: 0.42 }),
      pulse: bass('basses', 38, [[0, 0.5], [0.5, 0.5], [2, 0.5], [2.5, 0.5]], 0.55),
      pad: pad('violas', 55, 0.3),
      horns: line('horns', 57, 0.45),
      brassL: line('brass', 55, 0.4),
      choir: pad('choir', 62, 0.35),
      timp: timp([0], 1, 0.45),
      timp2: timp([0, 2], 1, 0.6),
      timpR: timp([0, 2], 1, 0.65, true),
    },
    form: [
      { s: 'A', dyn: 0.5, from: 0.3, layers: ['pulse', 'pad', 'timp'] },
      { s: 'A', dyn: 0.65, layers: [mel('horns', -1, 0.8), 'ost', 'pulse', 'timp'] },
      { s: 'B', dyn: 0.8, layers: [mel('violins', 0, 0.8), 'horns', 'ost', 'pulse', 'timp'] },
      { s: 'A', dyn: 0.9, layers: [mel('brass', 0, 0.75), 'choir', 'ost', 'pulse', 'timp2'] },
      { s: 'B', dyn: 1, layers: [mel('violins', 0, 0.85), mel('violins', 1, 0.45), mel('flute', 1, 0.35), mel('trombone', -1, 0.45), 'brassL', 'choir', 'ost', 'pulse', 'timpR'] },
      { s: 'A', dyn: 0.6, from: 0.8, rit: 0.3, layers: [mel('horns', -1, 0.75), 'pad', 'pulse'] },
      { s: 'End', dyn: 0.5, rit: 0.4, layers: [mel('horns', -1, 0.7), 'pad', bass('basses', 38, [[0, 4]], 0.5), timp([0], 1, 0.6, true)] },
    ],
  },
];

export const pieceById = (id) => PIECES.find((p) => p.id === id);

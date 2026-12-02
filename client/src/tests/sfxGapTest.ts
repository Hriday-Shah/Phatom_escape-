/**
 * 'ui' and 'click' share one SFX gap so two hooks cannot stack the same tone.
 */
import { resetSfxGaps, sfxGapGroup, takeSfxGap } from '../audio/sfx';

export function testSfxGaps(): void {
  console.log('SFX gap / click aliases');
  if (sfxGapGroup('ui') !== 'ui' || sfxGapGroup('click') !== 'ui') {
    throw new Error('ui and click must share a gap group');
  }
  if (sfxGapGroup('phase') !== 'phase' || sfxGapGroup('footstep') !== 'footstep') {
    throw new Error('other names keep their own gap');
  }

  resetSfxGaps();
  if (!takeSfxGap('ui', 1000)) throw new Error('first ui should play');
  if (takeSfxGap('click', 1002)) throw new Error('click 2ms later must not stack on ui');
  if (takeSfxGap('ui', 1080)) throw new Error('ui still inside the 90ms gap');
  if (!takeSfxGap('click', 1090)) throw new Error('click at +90ms should play');

  resetSfxGaps();
  if (!takeSfxGap('click', 0) || takeSfxGap('ui', 1)) {
    throw new Error('ui must not stack on a click 1ms earlier');
  }

  resetSfxGaps();
  if (!takeSfxGap('ui', 0) || !takeSfxGap('phase', 0) || !takeSfxGap('footstep', 0)) {
    throw new Error('unrelated names must not share the ui/click gap');
  }

  resetSfxGaps();
  if (!takeSfxGap('ui', 0) || takeSfxGap('ui', 50) || !takeSfxGap('ui', 90)) {
    throw new Error('same-name ui gap of 90ms');
  }

  console.log('  ✓ ui/click share a gap; other names do not; 90ms window');
}

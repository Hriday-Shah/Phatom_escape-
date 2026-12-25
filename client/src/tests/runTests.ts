/**
 * Run all tests
 */

import { runPathfindingTest } from './pathfindingTest';
import { runManifestTest } from './manifestTest';
import { runGapRuleTest } from './gapRuleTest';
import { runContainmentTest } from './containmentTest';
import { runShellLayoutTest } from './shellLayoutTest';
import { runTargetingTest } from './targetingTest';
import { runRealTimerTest } from './realTimerTest';
import { runHomeSettingsTest } from './homeSettingsTest';
import { runHauntBackdropTest } from './hauntBackdropTest';
import { testCinematics } from './cinematicsTest';
import { runChaseCueTest } from './chaseCueTest';
import { runCombatScreenFxTest } from './combatScreenFxTest';
import { runRandomHideTest } from './randomHideTest';
import { testWaitingArt } from './waitingArtTest';
import { testAudioFear } from './audioFearTest';
import { testSfxHooks } from './sfxHookTest';
import { testSfxGaps } from './sfxGapTest';
import { testMusicScore } from './musicScoreTest';
import { runMusicRenderPlay } from './musicRenderPlay';
import { runClickSfxPlay } from './clickSfxPlay';
import { runHomeMenuPlay } from './homeMenuPlay';
import { runHideMenuScrollPlay } from './hideMenuScrollPlay';
import { runPhantomButtonsPlay } from './phantomButtonsPlay';
import { runLoginLobbyTriggerPlay } from './loginLobbyTriggerPlay';
import { runLobbyTest } from './lobbyTest';
import { runFacingFilterTest } from './facingFilterTest';
import { runNetTest } from './netTest';
import { runOnlineSpawnTest } from './onlineSpawnTest';
import { runMinigameTest } from './minigameTest';
import { runHouseFloorsTest } from './houseFloorsTest';
import { runRoundPhaseTest } from './roundPhaseTest';
import { runBedroomRulesTest } from './bedroomRulesTest';
import { runPhantomHudTest } from './phantomHudTest';
import { runHidePlacementTest } from './hidePlacementTest';
import { runInterestTest } from './interestTest';
import { runPaceTest } from './paceTest';
import { runFootstepTest } from './footstepTest';
import { runEscapePuzzleTest } from './escapePuzzleTest';
import { runEndScreenTest } from './endScreenTest';
import { runEndingsTest } from './endingsTest';
import { runEndScreenPlay } from './endScreenPlay';
import { runLobbyLayoutPlay } from './lobbyLayoutPlay';
import { runWaitingQuitPlay } from './waitingQuitPlay';
import { runCombatTest } from './combatTest';
import { runPickupTest } from './pickupTest';
import { runBugBatchTest } from './bugBatchTest';
import { runHidingCleanupTest } from './hidingCleanupTest';
import { runFlashlightModeTest } from './flashlightModeTest';
import { runFlashlightModePlay } from './flashlightModePlay';

console.log('Running tests...\n');

async function main(): Promise<void> {
try {
  runManifestTest();
  runPathfindingTest();
  runGapRuleTest();
  runContainmentTest();
  runShellLayoutTest();
  runTargetingTest();
  runRealTimerTest();
  runHomeSettingsTest();
  runHauntBackdropTest();
  testCinematics();
  runChaseCueTest();
  runCombatScreenFxTest();
  runRandomHideTest();
  testWaitingArt();
  testAudioFear();
  testSfxHooks();
  testSfxGaps();
  testMusicScore();
  runLobbyTest();
  runFacingFilterTest();
  await runNetTest();
  runOnlineSpawnTest();
  runMinigameTest();
  runHouseFloorsTest();
  runRoundPhaseTest();
  runBedroomRulesTest();
  runPhantomHudTest();
  runHidePlacementTest();
  runInterestTest();
  runPaceTest();
  runFootstepTest();
  runEscapePuzzleTest();
  runEndScreenTest();
  runEndingsTest();
  await runEndScreenPlay();
  await runLobbyLayoutPlay();
  await runWaitingQuitPlay();
  await runClickSfxPlay();
  await runHomeMenuPlay();
  await runHideMenuScrollPlay();
  await runPhantomButtonsPlay();
  await runLoginLobbyTriggerPlay();
  await runMusicRenderPlay();
  runCombatTest();
  runPickupTest();
  runBugBatchTest();
  runHidingCleanupTest();
  runFlashlightModeTest();
  await runFlashlightModePlay();
  console.log('\n✅ All tests passed!');
  process.exit(0);
} catch (error) {
  console.error('\n❌ Tests failed:', error);
  process.exit(1);
}
}

void main();

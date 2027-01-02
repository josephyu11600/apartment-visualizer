import { Tooltip } from '@base-ui/react/tooltip';
import { MotionConfig, useReducedMotion } from 'motion/react';
import { useEffect } from 'react';
import Viewport from './scene/Viewport';
import { useStore } from './store';
import { ApartmentConfirm } from './ui/ApartmentConfirm';
import { Catalogue } from './ui/Catalogue';
import { DaylightBar } from './ui/DaylightBar';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { FileDrop } from './ui/FileDrop';
import { ImportDialog } from './ui/ImportDialog';
import { Inspector } from './ui/Inspector';
import { Joystick } from './ui/Joystick';
import { useUnlockOnPlace } from './ui/lock';
import { COARSE, useMedia } from './ui/media';
import { Messages } from './ui/Messages';
import { Plans } from './ui/Plans';
import { ProjectMenu } from './ui/ProjectMenu';
import { useShortcuts } from './ui/shortcuts';
import { startSession } from './ui/session';
import { Toolbar } from './ui/Toolbar';
import { TouchPlace } from './ui/TouchPlace';
import { useUi } from './ui/uiStore';
import { useMobileViewport } from './ui/viewport';

export default function App() {
  const photo = useStore((s) => s.renderMode === 'photo');
  const placing = useStore((s) => s.draggingAssetId !== null);
  const interacting = useStore((s) => s.interacting);
  const still = useReducedMotion();
  const touch = useMedia(COARSE);
  const walking = useStore((s) => s.cameraMode === 'walk');
  const drawer = useUi((s) => s.drawer);
  useMobileViewport();
  useShortcuts();
  useUnlockOnPlace();
  useEffect(() => startSession(), []);

  return (
    <MotionConfig transition={{ duration: still ? 0 : 0.18, ease: [0.3, 0.7, 0.2, 1] }}>
      <Tooltip.Provider delay={400}>
        <div className={interacting ? 'app interacting' : 'app'}>
          <main className="stage">
            <ErrorBoundary><Viewport /></ErrorBoundary>
          </main>
          <ProjectMenu />
          <Toolbar />
          {!photo && <Catalogue />}
          {!photo && <Inspector />}
          <DaylightBar />
          {!photo && placing && (touch
            ? <TouchPlace />
            : <p className="hint glass" role="status">Click in the room to place. Esc to cancel.</p>)}
          {!photo && !placing && touch && walking && !drawer && <Joystick />}
          <Messages />
          <ImportDialog />
          <Plans />
          <ApartmentConfirm />
          <FileDrop />
        </div>
      </Tooltip.Provider>
    </MotionConfig>
  );
}

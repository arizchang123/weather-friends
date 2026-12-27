import type { Transition } from 'motion/react';

export const loadMotionFeatures = () =>
  import('./motionFeatures').then((module) => module.default);

/** iOS-style ease matching BottomSheet dismiss curve. */
export const IOS_EASE = [0.32, 0.72, 0, 1] as const;

/** Snappy, tightly damped spring for shared sliding pill indicators. */
export const PILL_SPRING: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.85,
};

/** Smooth, weighted spring for city cards gliding into sorted grid positions. */
export const CARD_LAYOUT_SPRING: Transition = {
  type: 'spring',
  stiffness: 400,
  damping: 36,
  mass: 0.95,
};

/** Expandable card drawer height & opacity choreography. */
export const DETAILS_EXPAND_TRANSITION: Transition = {
  height: { duration: 0.3, ease: IOS_EASE },
  opacity: { duration: 0.22, ease: 'easeOut', delay: 0.04 },
};

export const DETAILS_COLLAPSE_TRANSITION: Transition = {
  height: { duration: 0.24, ease: IOS_EASE },
  opacity: { duration: 0.14, ease: 'easeIn' },
};

/** Inner drawer content subtle vertical settle. */
export const DETAILS_INNER_EXPAND_TRANSITION: Transition = {
  duration: 0.26,
  ease: IOS_EASE,
  delay: 0.03,
};

export const DETAILS_INNER_COLLAPSE_TRANSITION: Transition = {
  duration: 0.14,
  ease: 'easeIn',
};

/** Dismissible banner height/opacity collapse. */
export const BANNER_TRANSITION: Transition = {
  height: { duration: 0.24, ease: IOS_EASE },
  marginBottom: { duration: 0.24, ease: IOS_EASE },
  opacity: { duration: 0.18, ease: 'easeOut' },
};

/** Toast notification pop-in and soft fade-out. */
export const TOAST_ENTER_TRANSITION: Transition = {
  type: 'spring',
  stiffness: 480,
  damping: 34,
  mass: 0.85,
};

export const TOAST_EXIT_TRANSITION: Transition = {
  duration: 0.16,
  ease: IOS_EASE,
};

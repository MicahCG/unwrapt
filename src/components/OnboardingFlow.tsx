import React from 'react';
import MiddlewareOnboarding from '@/components/onboarding2/MiddlewareOnboarding';
// PHASE-2 previous agent onboarding (intel chat, gacha, combined paywall) remains in
// AgentOnboardingFlow.tsx for reference. Middleware launch uses the story below.

interface OnboardingFlowProps {
  /** Invoked after onboarding completes (recipients created). */
  onBack: () => void | Promise<void>;
}

/**
 * Middleware launch onboarding: connect calendar, then Thea's story, then VIP.
 * The previous intel / gacha flow stays in AgentOnboardingFlow.tsx.
 */
const OnboardingFlow: React.FC<OnboardingFlowProps> = ({ onBack }) => {
  return <MiddlewareOnboarding onComplete={onBack} />;
};

export default OnboardingFlow;

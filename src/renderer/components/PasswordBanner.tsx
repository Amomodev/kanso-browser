import React from 'react';
import { KeyRound } from 'lucide-react';
import type { PasswordPromptState, VaultStatus } from '../../shared/types';

interface PasswordBannerProps {
  prompt: PasswordPromptState | null;
  vaultStatus: VaultStatus;
}

export const PasswordBanner: React.FC<PasswordBannerProps> = ({ prompt, vaultStatus }) => {
  if (!prompt) return null;

  const needsUnlock = !vaultStatus.initialized || !vaultStatus.unlocked;

  return (
    <div className="password-banner">
      <div className="password-banner-info">
        <KeyRound size={15} style={{ color: 'var(--accent)', flexShrink: 0 }} />
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {prompt.isUpdate ? 'Update saved password' : 'Save password'} for{' '}
          <strong>{prompt.username || 'this account'}</strong> on{' '}
          <strong>{prompt.origin}</strong>?
        </span>
      </div>
      <div className="password-banner-actions">
        <button
          className="btn btn-sm btn-primary"
          onClick={() => void window.kanso.acceptPasswordPrompt()}
        >
          {needsUnlock ? 'Open Vault' : prompt.isUpdate ? 'Update' : 'Save'}
        </button>
        <button
          className="btn btn-sm"
          onClick={() => void window.kanso.dismissPasswordPrompt()}
        >
          Never / Dismiss
        </button>
      </div>
    </div>
  );
};

import React from 'react';
import Button from '../ui/Button';
import Toast from '../ui/Toast';
import CreditBadge from './CreditBadge';
import WalletErrorRecovery from './WalletErrorRecovery';
import { useWallet, useProfile } from '../../hooks';
import { truncateAddress } from '../../services';
import { useI18n } from '@/i18n';

interface WalletConnectProps {
  className?: string;
}

const WalletConnect: React.FC<WalletConnectProps> = ({ className }) => {
  const { t } = useI18n();
  const { publicKey, connected, connecting, error, walletError, connect, disconnect, setError } = useWallet();
  const { profile } = useProfile();
  const [isDisconnectDialogOpen, setIsDisconnectDialogOpen] = React.useState(false);

  const handleDisconnect = () => {
    setIsDisconnectDialogOpen(false);
    disconnect();
  };

  if (connected && publicKey) {
    return (
      <div className={`flex items-center gap-3 ${className || ''}`}>
        <div className="flex items-center gap-2">
          {profile && <CreditBadge score={profile.creditScore} showScore={false} />}
          <span className="text-sm font-mono font-bold border-2 border-black bg-white px-3 py-1.5 shadow-[2px 2px 0px 0px_rgba(0,0,0,1)]">
            {truncateAddress(publicKey)}
          </span>
        </div>
        <Button variant="outline" size="sm" onClick={() => setIsDisconnectDialogOpen(true)}>
          {t("wallet.disconnect")}
        </Button>
      </div>
    );
  }

  return (
    <>
      <Button
        size="sm"
        onClick={connect}
        aria-busy={connecting}
        loading={connecting}
        className={className}
      >
        {connecting ? t("wallet.connecting") : t("wallet.connect")}
      </Button>

      {walletError ? (
        <WalletErrorRecovery onRetry={connect} />
      ) : error ? (
        <Toast
          message={error}
          type="error"
          onClose={() => setError(null)}
        />
      ) : null}
    </>
  );
};

export default WalletConnect;

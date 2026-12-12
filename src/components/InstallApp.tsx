import React from 'react';
import { buttonVariants } from './ui/button';
import { Download } from 'lucide-react';
import { DownloadAppLink } from './AppDownload';
import { useTranslation } from 'react-i18next';

const InstallApp: React.FC = () => {
  const { t } = useTranslation();
  const [isStandalone, setIsStandalone] = React.useState(false);

  function isAppStandalone() {
    // For iOS
    if ('standalone' in navigator) {
      return (navigator as unknown as { standalone: boolean }).standalone;
    }
    // For Android
    if (window.matchMedia('(display-mode: standalone)').matches) {
      return true;
    }
    // Fallback for browsers that don't support the above methods
    return false;
  }

  React.useEffect(() => {
    if (isAppStandalone()) {
      setIsStandalone(true);
    }
  }, []);

  if (isStandalone) {
    return null;
  }

  return (
    <>
      <DownloadAppLink className={buttonVariants({ className: 'w-[250px] gap-2 md:gap-0' })}>
        <Download className="mr-2 h-5 w-5 text-primary-foreground" />
        {t('app_download.download_app')}
      </DownloadAppLink>

      <p>{t('common.or')}</p>
    </>
  );
};

export default InstallApp;

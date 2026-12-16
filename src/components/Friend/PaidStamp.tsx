import Image from 'next/image';
import { useTranslation } from 'react-i18next';

import { type PaidReceipt, explanationMoney } from '~/utils/explanation';
import { Button } from '../ui/button';

export const PaidStamp = ({ receipt, done }: { receipt: PaidReceipt; done: () => void }) => {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-2 py-6 text-center" role="status">
      <h2 className="font-semibold">{t('explanation.recorded')}</h2>
      <div className="paid-stamp my-5 w-[252px] max-w-full">
        <Image
          src="/paper/v3/thumbs/paid/paid-light.webp"
          width={840}
          height={480}
          alt=""
          className="dark:hidden"
          unoptimized
          priority
        />
        <Image
          src="/paper/v3/thumbs/paid/paid-dark.webp"
          width={840}
          height={480}
          alt=""
          className="hidden dark:block"
          unoptimized
          priority
        />
      </div>
      <p className="text-lg font-medium">
        {t(receipt.paying ? 'explanation.paid' : 'explanation.received', { name: receipt.name })}
      </p>
      <p className="text-4xl font-semibold tabular-nums">
        {explanationMoney(BigInt(receipt.cents), receipt.currency)}
      </p>
      <Button onClick={done} className="mt-8 w-40">
        {t('split.done')}
      </Button>
    </div>
  );
};

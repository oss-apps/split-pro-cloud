import { GroupAvatar } from '~/components/ui/avatar';
import React, { useRef, useState } from 'react';
import { AppDrawer } from '~/components/ui/drawer';
import { Input } from '~/components/ui/input';
import { api } from '~/utils/api';
import { useRouter } from 'next/router';
import { toast } from 'sonner';
import { z } from 'zod';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Form, FormControl, FormField, FormItem, FormMessage } from '../ui/form';
import { Button } from '../ui/button';
import { CURRENCIES } from '~/lib/currency';
import { useAddExpenseStore } from '~/store/addStore';
import { useRecentCurrencies } from '~/hooks/useRecentCurrencies';
import { useCurrencyName } from '~/hooks/useCurrencyName';
import { useTranslation } from 'react-i18next';

const groupSchema = z.object({
  name: z
    .string({ required_error: 'account.name_required' })
    .min(1, { message: 'account.name_required' }),
});

export const CreateGroup: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useTranslation();
  const currencyName = useCurrencyName();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const preferredCurrency = useAddExpenseStore((s) => s.preferredCurrency);
  const { recent: recentCurrencies, remember: rememberCurrency } = useRecentCurrencies();
  const [currency, setCurrency] = useState<string | undefined>();
  const groupCurrency = currency ?? preferredCurrency ?? 'USD';

  const createGroup = api.group.create.useMutation(undefined);
  const utils = api.useUtils();

  const groupForm = useForm<z.infer<typeof groupSchema>>({
    resolver: zodResolver(groupSchema),
  });

  const router = useRouter();

  // Set right away, unlike `isLoading`, and held until the new group's page opens.
  const submitting = useRef(false);

  function onGroupSubmit(values: z.infer<typeof groupSchema>) {
    if (submitting.current) {
      return;
    }

    submitting.current = true;
    // These callbacks don't run once the user has left the page, so it can't pull them back.
    createGroup.mutate(
      { name: values.name, currency: groupCurrency },
      {
        onSuccess: (data) => {
          rememberCurrency(data.defaultCurrency);
          utils.group.getAllGroupsWithBalances.refetch().catch(console.error);
          router
            .push(`/groups/${data.id}`)
            .then(() => setDrawerOpen(false))
            .catch(console.error)
            .finally(() => {
              submitting.current = false;
            });
        },
        onError: () => {
          submitting.current = false;
          toast.error(t('common.something_went_wrong'));
        },
      },
    );
  }

  return (
    <>
      <AppDrawer
        open={drawerOpen}
        onOpenChange={(openVal) => {
          if (openVal !== drawerOpen) setDrawerOpen(openVal);
          // Every new group starts from the user's own currency.
          if (openVal) setCurrency(undefined);
        }}
        trigger={children}
        leftAction={t('common.cancel')}
        leftActionOnClick={() => setDrawerOpen(false)}
        title={t('groups.create_title')}
        className="h-[70vh]"
        actionTitle={t('common.submit')}
        actionDisabled={createGroup.isLoading}
        actionOnClick={async () => {
          await groupForm.handleSubmit(onGroupSubmit)();
        }}
      >
        <div className="w-full">
          <Form {...groupForm}>
            <form
              onSubmit={groupForm.handleSubmit(onGroupSubmit)}
              className="mt-4 flex w-full items-start gap-4"
            >
              <GroupAvatar size={50} group={{ id: 0, name: groupForm.watch('name') ?? '' }} />
              <FormField
                control={groupForm.control}
                name="name"
                render={({ field }) => (
                  <FormItem className="w-full">
                    <FormControl>
                      <Input
                        placeholder={t('groups.name_placeholder')}
                        className="w-full py-2 text-lg"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </form>
          </Form>
          <label className="mt-6 flex items-center justify-between gap-4 text-sm text-muted-foreground">
            {t('groups.currency')}
            <select
              value={groupCurrency}
              onChange={(e) => setCurrency(e.target.value)}
              className="h-10 max-w-[60%] rounded-md border bg-background px-3 text-foreground"
            >
              {recentCurrencies.length ? (
                <optgroup label={t('add.recent')}>
                  {recentCurrencies.map((code) => (
                    <option key={code} value={code}>
                      {code} ·{' '}
                      {currencyName(code, CURRENCIES.find((c) => c.code === code)?.name ?? code)}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              <optgroup label={t('add.all_currencies')}>
                {CURRENCIES.filter((c) => !recentCurrencies.includes(c.code)).map((c) => (
                  <option key={`${c.code}-${c.name}`} value={c.code}>
                    {c.code} · {currencyName(c.code, c.name)}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <p className="mt-2 text-xs text-muted-foreground">{t('groups.currency_hint')}</p>
        </div>
      </AppDrawer>
    </>
  );
};

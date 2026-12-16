import { EmptyState } from '~/components/EmptyState';
import { emptyCopy } from '~/utils/emptyStates';
import Router from 'next/router';
import { RowList } from '~/components/ui/row-list';
import { ApiScope } from '@prisma/client';
import { AppWindow, Check, ChevronLeft, Copy, KeyRound, Plus } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import MainLayout from '~/components/Layout/MainLayout';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '~/components/ui/alert-dialog';
import { Button } from '~/components/ui/button';
import { AppDrawer } from '~/components/ui/drawer';
import { Input } from '~/components/ui/input';
import { type NextPageWithUser } from '~/types';
import { api } from '~/utils/api';
import { cn } from '~/lib/utils';

const formatDate = (date: Date, locale: string) =>
  new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(date);

const CopyField: React.FC<{ value: string; label: string; wrap?: boolean }> = ({
  value,
  label,
  wrap = false,
}) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 py-1 pl-3 pr-1">
      <code
        className={cn('min-w-0 flex-1 font-mono text-sm', wrap ? 'break-all py-1' : 'truncate')}
        aria-label={label}
      >
        {value}
      </code>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('api_access.copy')}
        onClick={() => {
          navigator.clipboard
            .writeText(value)
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
            .catch(console.error);
        }}
      >
        {copied ? <Check className="h-4 w-4 text-positive" /> : <Copy className="h-4 w-4" />}
      </Button>
    </div>
  );
};

const ScopeOption: React.FC<{
  selected: boolean;
  title: string;
  hint: string;
  onSelect: () => void;
}> = ({ selected, title, hint, onSelect }) => (
  <button
    type="button"
    role="radio"
    aria-checked={selected}
    onClick={onSelect}
    className={cn(
      'w-full rounded-lg border p-3 text-left transition-colors',
      selected ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/50',
    )}
  >
    <div className="font-medium">{title}</div>
    <div className="text-sm text-muted-foreground">{hint}</div>
  </button>
);

const CreateKey: React.FC = () => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const createKey = api.apiAccess.createKey.useMutation();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<ApiScope>(ApiScope.READ);
  const [created, setCreated] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setCreated(null);
    setName('');
    setScope(ApiScope.READ);
  };

  const submit = async () => {
    if (!name.trim()) {
      toast.error(t('api_access.name_required'));
      return;
    }
    try {
      const result = await createKey.mutateAsync({ name: name.trim(), scope });
      setCreated(result.key);
      utils.apiAccess.list.invalidate().catch(console.error);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('api_access.create_failed'));
    }
  };

  return (
    <AppDrawer
      trigger={
        <Button size="sm" className="gap-1">
          <Plus className="h-4 w-4" />
          {t('api_access.create_key')}
        </Button>
      }
      onTriggerClick={() => setOpen(true)}
      open={open}
      onClose={close}
      onOpenChange={(next) => (next ? setOpen(true) : close())}
      leftAction={t('common.close')}
      title={created ? t('api_access.created_title') : t('api_access.create_key')}
      className="h-[80vh]"
      actionTitle={created ? t('api_access.done') : t('api_access.create')}
      actionDisabled={createKey.isLoading}
      actionOnClick={created ? close : submit}
    >
      {created ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">{t('api_access.created_hint')}</p>
          <CopyField value={created} label={t('api_access.key')} wrap />
        </div>
      ) : (
        <form
          className="mt-4 flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit().catch(console.error);
          }}
        >
          <label className="flex flex-col gap-2">
            <span className="text-sm font-medium">{t('api_access.key_name')}</span>
            <Input
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('api_access.key_name_placeholder')}
            />
          </label>
          <div
            className="flex flex-col gap-2"
            role="radiogroup"
            aria-label={t('api_access.access')}
          >
            <span className="text-sm font-medium">{t('api_access.access')}</span>
            <ScopeOption
              selected={ApiScope.READ === scope}
              title={t('api_access.read_only')}
              hint={t('api_access.read_only_hint')}
              onSelect={() => setScope(ApiScope.READ)}
            />
            <ScopeOption
              selected={ApiScope.WRITE === scope}
              title={t('api_access.read_write')}
              hint={t('api_access.read_write_hint')}
              onSelect={() => setScope(ApiScope.WRITE)}
            />
          </div>
        </form>
      )}
    </AppDrawer>
  );
};

const RevokeKey: React.FC<{ id: string; name: string }> = ({ id, name }) => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const revokeKey = api.apiAccess.revokeKey.useMutation();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive">
          {t('api_access.revoke')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-w-xs rounded-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('api_access.revoke_title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('api_access.revoke_description', { name })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            size="sm"
            variant="destructive"
            onClick={async () => {
              try {
                await revokeKey.mutateAsync({ id });
                toast.success(t('api_access.revoked'));
                await utils.apiAccess.list.invalidate();
              } catch {
                toast.error(t('common.something_went_wrong'));
              }
            }}
          >
            {t('api_access.revoke')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const Disconnect: React.FC<{ id: string; name: string }> = ({ id, name }) => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const revoke = api.apiAccess.revokeConnection.useMutation();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive">
          {t('api_access.disconnect')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-w-xs rounded-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('api_access.disconnect_title', { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('api_access.disconnect_description')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            size="sm"
            variant="destructive"
            onClick={async () => {
              try {
                await revoke.mutateAsync({ id });
                toast.success(t('api_access.disconnected'));
                await utils.apiAccess.list.invalidate();
              } catch {
                toast.error(t('common.something_went_wrong'));
              }
            }}
          >
            {t('api_access.disconnect')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const ApiAccessPage: NextPageWithUser = () => {
  const { t, i18n } = useTranslation();
  const list = api.apiAccess.list.useQuery();

  return (
    <>
      <Head>
        <title>{t('api_access.title')}</title>
      </Head>
      <MainLayout hideAppBar>
        {/* Room for the bottom navigation on phones */}
        <div className="px-4 pb-28 pt-4 lg:pb-12">
          <Link href="/account">
            <Button variant="ghost" size="sm" className="-ml-2 gap-1 px-2 text-primary">
              <ChevronLeft className="h-4 w-4" />
              {t('nav.account')}
            </Button>
          </Link>
          <h1 className="mt-2 text-3xl font-semibold">{t('api_access.title')}</h1>
          <p className="mt-2 text-muted-foreground">{t('api_access.intro')}</p>

          <section className="mt-8 flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t('api_access.mcp_title')}</h2>
            <p className="text-sm text-muted-foreground">{t('api_access.mcp_hint')}</p>
            {list.data ? (
              <CopyField value={list.data.mcpUrl} label={t('api_access.mcp_title')} />
            ) : null}
            <Link
              href="/docs/connect"
              className="text-sm text-primary underline-offset-4 hover:underline"
            >
              {t('api_access.docs_link')}
            </Link>
          </section>

          <section className="mt-8">
            <h2 className="text-lg font-semibold">{t('api_access.apps_title')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t('api_access.apps_hint')}</p>
            <RowList as="ul" variant="card" className="mt-4">
              {list.data?.connections.length ? (
                list.data.connections.map((connection) => (
                  <li key={connection.id} className="flex items-center gap-3 p-3">
                    <AppWindow className="h-5 w-5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{connection.name}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {connection.canWrite
                          ? t('api_access.read_write')
                          : t('api_access.read_only')}{' '}
                        ·{' '}
                        {connection.lastUsedAt
                          ? t('api_access.last_used', {
                              date: formatDate(connection.lastUsedAt, i18n.language),
                            })
                          : `${emptyCopy(t, 'access-unused').title} · ${emptyCopy(t, 'access-unused').line}`}
                      </div>
                    </div>
                    <Disconnect id={connection.id} name={connection.name} />
                  </li>
                ))
              ) : (
                <li className="p-4 text-sm text-muted-foreground">
                  {!list.data && (list.isPaused || list.isError) ? (
                    <EmptyState
                      id={list.isPaused ? 'offline' : 'access-error'}
                      onAction={() => void list.refetch()}
                    />
                  ) : list.isLoading ? (
                    '…'
                  ) : (
                    <EmptyState
                      compact
                      id="apps-new"
                      onAction={() => void Router.push('/docs/connect')}
                    />
                  )}
                </li>
              )}
            </RowList>
          </section>

          <section className="mt-8">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">{t('api_access.keys_title')}</h2>
              <CreateKey />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{t('api_access.keys_hint')}</p>
            <RowList as="ul" variant="card" className="mt-4">
              {list.data?.keys.length ? (
                list.data.keys.map((key) => (
                  <li key={key.id} className="flex items-center gap-3 p-3">
                    <KeyRound className="h-5 w-5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{key.name}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        <code>{key.prefix}…</code> ·{' '}
                        {ApiScope.WRITE === key.scope
                          ? t('api_access.read_write')
                          : t('api_access.read_only')}{' '}
                        ·{' '}
                        {key.lastUsedAt
                          ? t('api_access.last_used', {
                              date: formatDate(key.lastUsedAt, i18n.language),
                            })
                          : `${emptyCopy(t, 'access-unused').title} · ${emptyCopy(t, 'access-unused').line}`}
                      </div>
                    </div>
                    <RevokeKey id={key.id} name={key.name} />
                  </li>
                ))
              ) : (
                <li className="p-4 text-sm text-muted-foreground">
                  {!list.data ? list.isLoading ? '…' : null : <EmptyState compact id="keys-new" />}
                </li>
              )}
            </RowList>
          </section>
        </div>
      </MainLayout>
    </>
  );
};

ApiAccessPage.auth = true;

export default ApiAccessPage;

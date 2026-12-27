import { EmptyState } from '~/components/EmptyState';
import { emptyNotice } from '~/utils/emptyStates';
import { type GetServerSideProps, type NextPage } from 'next';
import Head from 'next/head';
import { type User } from '@prisma/client';
import { Input } from '~/components/ui/input';
import { toast } from 'sonner';
import { useState } from 'react';
import { type SplitwiseGroup, type NextPageWithUser, type SplitwiseUser } from '~/types';
import { api } from '~/utils/api';
import { Button } from '~/components/ui/button';
import MainLayout from '~/components/Layout/MainLayout';
import { RowList } from '~/components/ui/row-list';
import Link from 'next/link';
import { Checkbox } from '~/components/ui/checkbox';
import { DownloadCloud } from 'lucide-react';
import { LoadingSpinner } from '~/components/ui/spinner';
import { useRouter } from 'next/router';
import { PaperClipIcon } from '@heroicons/react/24/solid';
import { useTranslation } from 'react-i18next';

const ImportSpliwisePage: NextPageWithUser = () => {
  const { t } = useTranslation();
  const [usersWithBalance, setUsersWithBalance] = useState<Array<SplitwiseUser>>([]);
  const [groups, setGroups] = useState<Array<SplitwiseGroup>>([]);
  const [selectedUsers, setSelectedUsers] = useState<Record<string, boolean>>({});
  const [selectedGroups, setSelectedGroups] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState(false);
  const chooseFile = () => document.getElementById('splitwise-json')?.click();
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);

  const router = useRouter();

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;

    const file = files?.[0];

    if (!file) return;

    setFailed(false);
    setUploadedFile(file);

    try {
      const json = JSON.parse(await file.text()) as Record<string, unknown>;
      const friendsWithOutStandingBalance: Array<SplitwiseUser> = [];
      for (const friend of json.friends as Array<Record<string, unknown>>) {
        const balance = friend.balance as Array<{ currency_code: string; amount: string }>;
        if (balance.length && friend.registration_status === 'confirmed') {
          friendsWithOutStandingBalance.push(friend as SplitwiseUser);
        }
      }

      setUsersWithBalance(friendsWithOutStandingBalance);
      setSelectedUsers(
        friendsWithOutStandingBalance.reduce(
          (acc, user) => {
            acc[user.id] = true;
            return acc;
          },
          {} as Record<string, boolean>,
        ),
      );

      const _groups = (json.groups as Array<SplitwiseGroup>).filter(
        (g) => g.members.length > 0 && g.id !== 0,
      );

      setGroups(_groups);
      setSelectedGroups(
        _groups.reduce(
          (acc, group) => {
            acc[group.id] = true;
            return acc;
          },
          {} as Record<string, boolean>,
        ),
      );
    } catch {
      console.error('Failed to read Splitwise import');
      setUploadedFile(null);
      event.target.value = '';
      setFailed(true);
    }
  };

  const importMutation = api.user.importUsersFromSplitWise.useMutation();

  function onImport() {
    importMutation.mutate(
      {
        usersWithBalance: usersWithBalance.filter((user) => selectedUsers[user.id]),
        groups: groups.filter((group) => selectedGroups[group.id]),
      },
      {
        onSuccess: () => {
          toast.success(t('import.success'));
          router.push('/balances').catch((err) => console.error(err));
        },
        onError: () => toast.error(t('common.something_went_wrong')),
      },
    );
  }

  return (
    <>
      <Head>
        <title>{t('import.title')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout hideAppBar={true}>
        <div className="p-4">
          <div className="flex items-center justify-between">
            <div className="flex gap-4">
              <Link href="/balances">
                <Button variant="ghost" className="px-0 py-0 text-primary" size="sm">
                  {t('common.cancel')}
                </Button>
              </Link>
            </div>
            <div className="font-medium">{t('import.title')}</div>
            <div className="flex gap-4">
              <Button
                onClick={onImport}
                variant="ghost"
                className="px-0 py-0 text-primary"
                size="sm"
                disabled={importMutation.isLoading || !uploadedFile}
              >
                {t('import.import')}
              </Button>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-4">
            <label htmlFor="splitwise-json" className="w-full cursor-pointer rounded border">
              <div className="flex cursor-pointer px-3 py-[6px] ">
                <div className="flex items-center border-r pr-4 ">
                  <PaperClipIcon className="mr-2 h-4 w-4" />{' '}
                  <span className="hidden text-sm md:block">{t('import.choose_file')}</span>
                </div>
                <div className=" pl-4 text-muted-foreground  ">
                  {uploadedFile ? uploadedFile.name : emptyNotice(t, 'import-new')}
                </div>
              </div>
              <Input
                onChange={handleFileChange}
                id="splitwise-json"
                type="file"
                accept=".json"
                className="hidden"
              />
            </label>
            <Button
              onClick={onImport}
              disabled={!uploadedFile || importMutation.isLoading}
              className="w-[100px]"
              size="sm"
            >
              {importMutation.isLoading ? <LoadingSpinner /> : t('import.import')}
            </Button>
          </div>
          <div className="mt-4 text-sm text-muted-foreground">{t('import.note')}</div>

          {failed ? (
            <EmptyState compact id="import-failed" onAction={chooseFile} />
          ) : uploadedFile && !usersWithBalance.length && !groups.length ? (
            <EmptyState id="import-empty" onAction={chooseFile} />
          ) : uploadedFile ? (
            <>
              <div className="mt-8 font-semibold">
                {t('import.friends', { count: usersWithBalance.length })}
              </div>
              {usersWithBalance.length ? (
                <RowList className="mt-4 gap-3">
                  {usersWithBalance.map((user) => (
                    <div key={user.id} className="flex  items-center  justify-between gap-4">
                      <div className="flex shrink-0 items-center gap-2">
                        <Checkbox
                          checked={selectedUsers[user.id]}
                          onCheckedChange={(checked) => {
                            setSelectedUsers({ ...selectedUsers, [user.id]: checked });
                          }}
                        />
                        <div className="flex ">
                          <p>{`${user.first_name}${user.last_name ? ' ' + user.last_name : ''}`}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap justify-end gap-1">
                        {user.balance.map((b, index) => (
                          <span
                            key={b.currency_code}
                            className={`text-sm ${Number(b.amount) > 0 ? 'text-positive' : 'text-negative'}`}
                          >
                            {b.currency_code} {Math.abs(Number(b.amount)).toFixed(2)}
                            <span className="text-xs text-foreground">
                              {index !== user.balance.length - 1 ? ' + ' : ''}
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </RowList>
              ) : null}
              <div className="mt-8 font-semibold">
                {t('import.groups', { count: groups.length })}
              </div>
              {groups.length ? (
                <RowList className="mt-4 gap-3">
                  {groups.map((group) => (
                    <div key={group.id} className="flex justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={selectedGroups[group.id]}
                          onCheckedChange={(checked) => {
                            setSelectedGroups({ ...selectedGroups, [group.id]: checked });
                          }}
                        />
                        <div className="flex">
                          <p>{group.name}</p>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap justify-end gap-1">
                        {t('import.members', { count: group.members.length })}
                      </div>
                    </div>
                  ))}
                </RowList>
              ) : null}
            </>
          ) : (
            <div className="mt-20 flex flex-col items-center justify-center gap-4">
              {t('import.follow_link')}
              <Link href="https://export-splitwise.vercel.app/" target="_blank">
                <Button>
                  <DownloadCloud className="mr-2" />
                  {t('import.export_data')}
                </Button>
              </Link>
            </div>
          )}
        </div>
      </MainLayout>
    </>
  );
};

ImportSpliwisePage.auth = true;

export default ImportSpliwisePage;

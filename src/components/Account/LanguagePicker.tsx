import { EmptyState } from '~/components/EmptyState';
import React, { useState } from 'react';
import { Check, ChevronRight, Languages } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AppDrawer } from '../ui/drawer';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem } from '../ui/command';
import { cn } from '~/lib/utils';
import {
  SUPPORTED_LANGUAGES,
  getBrowserLanguage,
  getSavedLanguage,
  setLanguageSetting,
} from '~/utils/i18n';

const BROWSER = 'browser';

const languageName = (code: string) => SUPPORTED_LANGUAGES.find((l) => l.code === code)?.name;

/** Picks the language, or follows the browser's (the default). Saved on this device. */
export const LanguagePicker: React.FC = () => {
  const { t } = useTranslation();
  const [search, setSearch] = React.useState('');
  const [open, setOpen] = useState(false);
  // Read when rendered: the picker only shows on signed-in pages, after the language is applied.
  const [setting, setSetting] = useState(() => getSavedLanguage() ?? BROWSER);

  async function onSelect(next: string) {
    setOpen(false);
    setSetting(next);
    try {
      await setLanguageSetting(next);
    } catch (error) {
      console.error(error);
      toast.error(t('language.change_failed'));
    }
  }

  return (
    <AppDrawer
      trigger={
        <div className="flex w-full justify-between px-0 py-2 text-[16px] font-medium text-foreground hover:text-foreground/80">
          <div className="flex items-center gap-4">
            <Languages className="h-5 w-5 text-brand" />
            {t('language.title')}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">
              {BROWSER === setting ? t('language.browser') : languageName(setting)}
            </span>
            <ChevronRight className="h-6 w-6 text-muted-foreground" />
          </div>
        </div>
      }
      onTriggerClick={() => setOpen(true)}
      open={open}
      onOpenChange={(openVal) => {
        if (!openVal) setSearch('');
        if (openVal !== open) setOpen(openVal);
      }}
      leftAction={t('common.close')}
      title={t('language.title')}
      className="h-[70vh]"
      shouldCloseOnAction
    >
      <Command className="h-[50vh]">
        <CommandInput
          value={search}
          onValueChange={setSearch}
          className="text-lg"
          placeholder={t('language.search')}
        />
        <CommandEmpty>
          <EmptyState compact id="language-search" onAction={() => setSearch('')} />
        </CommandEmpty>
        <CommandGroup className="h-full overflow-auto">
          <CommandItem
            value={`${BROWSER} ${t('language.browser')}`}
            onSelect={() => void onSelect(BROWSER)}
          >
            <Check
              className={cn('mr-2 h-4 w-4', BROWSER === setting ? 'opacity-100' : 'opacity-0')}
            />
            <div className="flex flex-col">
              <span>{t('language.browser')}</span>
              <span className="text-xs text-muted-foreground">
                {languageName(getBrowserLanguage())}
              </span>
            </div>
          </CommandItem>
          {SUPPORTED_LANGUAGES.map((language) => (
            <CommandItem
              key={language.code}
              value={`${language.code} ${language.name}`}
              onSelect={() => void onSelect(language.code)}
            >
              <Check
                className={cn(
                  'mr-2 h-4 w-4',
                  language.code === setting ? 'opacity-100' : 'opacity-0',
                )}
              />
              {language.name}
            </CommandItem>
          ))}
        </CommandGroup>
      </Command>
    </AppDrawer>
  );
};

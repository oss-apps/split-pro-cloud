import { useEffect } from 'react';
import { useAddExpenseStore } from '~/store/addStore';

/** Both forms save the current draft immediately, whether a suggestion has arrived or not. */
export const useCategorySuggestion = (
  enabled: boolean,
  suggest: (text: string) => Promise<string>,
) => {
  const description = useAddExpenseStore((s) => s.description);
  const touched = useAddExpenseStore((s) => s.categoryTouched);
  const generation = useAddExpenseStore((s) => s.formGeneration);

  useEffect(() => {
    const text = description.trim();
    if (!enabled || touched || text.length < 3 || text.length > 500) return;
    let active = true;
    const timer = setTimeout(() => {
      void suggest(text)
        .then((category) => {
          const state = useAddExpenseStore.getState();
          if (
            active &&
            !state.categoryTouched &&
            // Already sent once: a retry must send the same expense.
            !state.saveKey &&
            state.formGeneration === generation &&
            state.description === description
          ) {
            useAddExpenseStore.setState({ category });
          }
        })
        .catch(() => {
          // A suggestion is optional. The draft already has the default category.
        });
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [description, enabled, generation, suggest, touched]);
};

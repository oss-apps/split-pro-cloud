import { Redirect } from 'expo-router';
import React from 'react';

import { initialExpenseRoute } from '@/providers/ExpenseShortcuts';
import { useAuthStore } from '@/store/authStore';

const Index = () => {
  const isSignedIn = useAuthStore((state) => 'signedIn' === state.status);

  return <Redirect href={isSignedIn ? (initialExpenseRoute ?? '/balances') : '/sign-in'} />;
};

export default Index;

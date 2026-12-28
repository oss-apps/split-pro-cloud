import { type Operation } from '../operation';
import {
  createExpense,
  deleteExpenseOp,
  editExpenseOp,
  getExpense,
  listExpenses,
  previewExpense,
  recordSettlement,
} from './expenses';
import { sendFeedback } from './feedback';
import { addFriend, addGroupMembers, createGroup, updateGroup } from './people';
import { createReceiptUpload } from './receipts';
import { findPeople, getBalances, listFriends, listGroups, me } from './read';

/**
 * Every operation of the public API, in the order tools are listed and documented. Adding one
 * here exposes it as a REST route, in the OpenAPI document and as an MCP tool.
 */
export const OPERATIONS: readonly Operation[] = [
  me,
  findPeople,
  listFriends,
  listGroups,
  getBalances,
  listExpenses,
  getExpense,
  previewExpense,
  addFriend,
  createGroup,
  updateGroup,
  addGroupMembers,
  createReceiptUpload,
  createExpense,
  editExpenseOp,
  deleteExpenseOp,
  recordSettlement,
  sendFeedback,
];

export const getOperation = (name: string) => OPERATIONS.find((op) => op.name === name);

/** REST operations returning HTTP 201, also used by the OpenAPI document. */
export const CREATED = [
  'create_group',
  'create_receipt_upload',
  'create_expense',
  'record_settlement',
  'send_feedback',
];

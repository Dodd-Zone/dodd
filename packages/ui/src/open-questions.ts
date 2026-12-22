import { createContext } from 'react';

interface OpenQuestions {
  /** The record that is open. */
  record: string;
  /** Every question that is open, or went away open, with the record it was asked about. */
  asked: Map<object, string>;
}

/** What a Side panel tells the questions in it. The next record finds its questions closed, also where the host closes them late. */
export const OpenQuestions = createContext<OpenQuestions | null>(null);

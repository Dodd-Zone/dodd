// One example per variant and state of Path picker (sheet 03 Inputs, 14), with folders that do not exist.
import { useState, type FormEvent, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { Field } from '../field/Field.tsx';
import { PathPicker, type PathListing, type PathPickerProps } from '../path-picker/PathPicker.tsx';
import { emit, type Example } from './actions.tsx';
import { posted } from './inputs.tsx';

const LONG = 'a-very-long-name-of-a-folder-that-somebody-made-to-keep-everything-of-one-year-in-one-place';
const DISK: Record<string, string[]> = {
  docs: ['brand/', 'guides/', 'README.md'],
  'docs/brand': ['archive/', 'icons/', 'atlas-logo.svg', 'logo-guide.md'],
  'docs/brand/archive': [],
  'docs/brand/icons': ['check.svg', 'clock.svg'],
  'docs/guides': [`${LONG}/`, 'start.md'],
  [`docs/guides/${LONG}`]: ['2026 (final).md'],
  notes: Array.from({ length: 200 }, (_, i) => `note-${i + 1}.md`),
};
const PLACES = [{ label: 'Documents', path: 'docs' }, { label: 'Notes', path: 'notes' }];
const read = (path = 'docs'): PathListing | undefined => DISK[path] && {
  path,
  parent: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : null,
  entries: DISK[path].map((name) => ({ name: name.replace('/', ''), path: `${path}/${name.replace('/', '')}`, kind: name.endsWith('/') ? 'dir' : 'file' })),
  places: PLACES,
  truncated: path === 'notes',
};
const wide = (): boolean => typeof matchMedia === 'function' && matchMedia('(min-width: 761px)').matches;
const box = (node: ReactNode) => <div className="ex-input">{node}</div>;

/** A host that answers at once. */
function Paths({ start, ...rest }: PathPickerProps & { start?: string }): ReactElement {
  const [listing, setListing] = useState(() => read(start) ?? null);
  const [error, setError] = useState('');
  const browse = (folder: string | undefined) => {
    emit(`browse:${folder}`);
    const found = read(folder);
    setError(found ? '' : 'There is no such folder. Check the path.');
    if (found) setListing(found);
  };
  return <PathPicker listing={listing} browseError={error} onBrowse={browse} onValueChange={(v) => emit(`path:${v}`)} {...rest} />;
}

/** A host that answers when a button is pressed. */
function Slow(): ReactElement {
  const [listing, setListing] = useState<PathListing | null>(null);
  const [asked, setAsked] = useState<string>();
  return (
    <div className="ex-input">
      <PathPicker aria-label="Path" listing={listing} onBrowse={setAsked} onValueChange={(v) => emit(`path:${v}`)} />
      <Button onClick={() => setListing(read(asked) ?? null)}>Answer</Button>
    </div>
  );
}

function PathForm(): ReactElement {
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); emit(posted(e.currentTarget)); };
  return (
    <form className="ex-input" aria-label="Add project" onSubmit={submit}>
      <Field label="Folder" help="Where the project is."><Paths name="folder" foldersOnly defaultValue="docs/brand" /></Field>
      <div className="ex-cluster"><Button type="submit" variant="primary">Add</Button><Button type="reset">Reset</Button></div>
    </form>
  );
}

export const pathExamples: readonly Example[] = [
  { name: 'empty', node: box(<Paths aria-label="Path" />) },
  { name: 'browsing', node: box(<Paths aria-label="Path" start="docs/brand" defaultOpen={wide()} />), frame: 'ex-taller' },
  { name: 'chosen', node: box(<Paths aria-label="Path" defaultValue="docs/brand/atlas-logo.svg" />) },
  { name: 'missing', node: box(<Field label="Path" help="A file or a folder."><Paths defaultValue="docs/brand/atlas-logo-2025.svg" missing /></Field>) },
  { name: 'error of its host', node: box(<Field label="Path" error="Choose a folder of this workspace."><Paths defaultValue="docs" /></Field>) },
  { name: 'folders only', node: <PathForm /> },
  { name: 'an answer that takes time', node: <Slow /> },
  { name: 'long path', node: box(<Paths aria-label="Path" defaultValue={`docs/guides/${LONG}/2026 (final).md`} />) },
  { name: 'disabled', node: box(<Paths aria-label="Path" defaultValue="docs/brand" disabled />) },
].map((e) => ({ component: 'Path picker', ...e }));

// The self-tests' runner: a check throws when it fails and is counted when it passes.
let passed = 0;
export const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
process.on('exit', (code) => {
  if (!code) console.log(`${passed} tests passed`);
});

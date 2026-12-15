import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { trackWindowsTree } from "./windows-process-tree.ts";

const root = { pid: -1, parent: process.pid, created: "2026-06-10T09:00:00.000000Z" };
const intermediary = { pid: -2, parent: root.pid, created: "2026-06-10T09:00:01.000000Z" };
const descendant = { pid: -3, parent: intermediary.pid, created: "2026-06-10T09:00:02.000000Z" };
const rows = (...processes: (typeof root)[]) => new Map(processes.map((p) => [p.pid, p]));

test("a missing intermediate PID cannot graft an unrelated descendant across snapshots", async () => {
  const child = Object.assign(new EventEmitter(), { pid: root.pid }) as unknown as ChildProcess;
  const snapshots = [
    rows(root, intermediary),
    // The verified intermediary exited. Its PID was reused by a process
    // outside the tree that spawned this child and then exited as well.
    rows(descendant),
  ];
  const tree = trackWindowsTree(child, Date.parse(root.created), async () => snapshots.shift()!);
  assert.equal(await tree.alive(), false);
});

test("a previously verified descendant stays tracked after its ancestors exit", async () => {
  const child = Object.assign(new EventEmitter(), { pid: root.pid }) as unknown as ChildProcess;
  const snapshots = [rows(root, intermediary, descendant), rows(descendant)];
  const tree = trackWindowsTree(child, Date.parse(root.created), async () => snapshots.shift()!);
  assert.equal(await tree.alive(), true);
});

test("a process older than its putative parent is excluded even in the same snapshot", async () => {
  const child = Object.assign(new EventEmitter(), { pid: root.pid }) as unknown as ChildProcess;
  const older = { ...descendant, created: root.created };
  const snapshots = [rows(root, intermediary, older), rows(older)];
  const tree = trackWindowsTree(child, Date.parse(root.created), async () => snapshots.shift()!);
  assert.equal(await tree.alive(), false);
});

test("a reused PID has to prove its membership again", async () => {
  const child = Object.assign(new EventEmitter(), { pid: root.pid }) as unknown as ChildProcess;
  const reused = { ...descendant, created: "2026-06-10T09:00:03.000000Z" };
  const snapshots = [rows(root, intermediary, descendant), rows(reused)];
  const tree = trackWindowsTree(child, Date.parse(root.created), async () => snapshots.shift()!);
  assert.equal(await tree.alive(), false);
});

test("an initial snapshot without the root cannot verify cleanup", async () => {
  const child = Object.assign(new EventEmitter(), { pid: root.pid }) as unknown as ChildProcess;
  const tree = trackWindowsTree(child, Date.parse(root.created), async () => rows(descendant));
  assert.equal(await tree.alive(), undefined);
});

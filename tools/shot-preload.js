'use strict';
// 仅开发用：给 dog.html 注入一份可控配置，便于离屏截图对比 SVG / Live2D 两种后端。
const { contextBridge } = require('electron');
const path = require('path');
const SPEC = require(path.join(__dirname, '..', 'shared', 'spec.js'));

const BREED = process.env.SHOT_BREED || 'shiba';
const BASE = JSON.parse(JSON.stringify(SPEC.DEFAULT_SETTINGS));
const dog = Object.assign({}, BASE.dogs[0], {
  id: 'shot-dog',
  breed: BREED,
  name: BREED,
  coatColor: process.env.SHOT_COAT || null,
  scale: 1,
  opacity: 1,
  position: null
});
// SHOT_QUIET=1：关掉所有被动反应（idle 随机动作、打字跟按、鼠标跟随、提醒）。
// 不关的话，测某个动作的过程中会突然插进一个随机动作，采到的指纹其实是别人的。
if (process.env.SHOT_QUIET === '1') {
  dog.reactions = Object.assign({}, dog.reactions, {
    typing: false, mouse: false, pet: false, shortcut: false,
    sleep: false, idlePlay: false, reminders: false
  });
  dog.idleRate = 0;
}
const settings = Object.assign({}, BASE, { dogs: [dog] });

const handlers = Object.create(null);
const stub = {
  spec: SPEC,
  appVersion: 'shot',
  on(channel, fn) { (handlers[channel] = handlers[channel] || []).push(fn); },
  send() { },
  getSettings: () => settings,
  pickImage: async () => null,
  updateState: async () => ({}),
  checkUpdate: async () => ({}),
  downloadUpdate: async () => ({}),
  installUpdate() { },
  skipUpdate() { },
  demo() { },
  locate() { },
  testReminder: async () => 0,
  openConfigDir() { },
  resetStats() { },
  elevatedState: async () => ({}),
  elevateNow() { },
  openSettings() { },
  quit() { },
  removeDog() { },
  __emit(channel, payload) {
    for (const fn of handlers[channel] || []) {
      try { fn(payload); } catch (e) { console.error(e); }
    }
  }
};
contextBridge.exposeInMainWorld('keydog', stub);
contextBridge.exposeInMainWorld('__shot', {
  init: () => stub.__emit('dog-init', { dog, settings }),
  settingsInit: () => stub.__emit('settings-init', settings),
  emit: (ch, p) => stub.__emit(ch, p),
  settings,
  dog
});

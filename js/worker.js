import { GearData } from './calc.js';
import { Finder } from './search.js';

let data;

self.onmessage = ({ data: message }) => {
  const { id, type } = message;
  try {
    if (type === 'load') {
      data = new GearData(message.raw);
      return;
    }
    const finder = new Finder(data, message.set, message.options, message.reference);
    const result = type === 'solve'
      ? finder.solve(message.keys, progress => self.postMessage({ id, progress }))
      : finder.alternatives(message.key);
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
};

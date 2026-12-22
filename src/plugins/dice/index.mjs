// Example plugin: "pc roll 2d6" rolls dice. Copy this folder to %APPDATA%\Ollie\plugins\<your-name> to start your own.
import { randomInt } from 'node:crypto';

export default {
  name: 'dice',
  description: 'Rolls dice: pc roll 2d6',
  commands: {
    roll: {
      help: 'roll dice, e.g. pc roll 2d6',
      run(arg) {
        const m = /^(\d{1,2})?d(\d{1,3})$/i.exec(String(arg || 'd6').trim());
        const n = Number(m?.[1] || 1), sides = Number(m?.[2]);
        if (!m || !n || n > 20 || !sides) return 'Try "pc roll 2d6" (up to 20 dice).';
        const rolls = Array.from({ length: n }, () => randomInt(1, sides + 1));
        return rolls.length > 1 ? `${rolls.join(' + ')} = ${rolls.reduce((a, b) => a + b, 0)}` : `You rolled ${rolls[0]}.`;
      },
    },
  },
  onStart(api) { api.log('ready'); },
};

import {relative} from 'node:path';
export default async function* results(source) {
  for await (const {type,data:d} of source) {
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    const status = d.skip ? 'skip' : d.todo ? 'todo' : type.slice(5);
    yield JSON.stringify([relative(process.cwd(), d.file ?? process.cwd()).replaceAll('\\','/'), d.name, status])+'\n';
  }
}

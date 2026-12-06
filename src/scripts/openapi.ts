import { writeFileSync } from 'node:fs';
import { describeApi } from '../application';

void describeApi()
  .then((document) => {
    writeFileSync(process.argv[2] ?? 'docs/openapi.json', JSON.stringify(document, null, 2) + '\n');
  })
  .catch(() => {
    process.stderr.write('Falha ao gerar o contrato OpenAPI.\n');
    process.exitCode = 1;
  });

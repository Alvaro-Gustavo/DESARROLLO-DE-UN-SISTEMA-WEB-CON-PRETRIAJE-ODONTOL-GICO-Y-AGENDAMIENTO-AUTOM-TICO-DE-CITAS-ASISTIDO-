import { Injectable } from '@nestjs/common';

import { RelojPort } from '../../domain/ports/reloj.port';

/** Implementacion real del puerto de tiempo. Los tests inyectan una fija. */
@Injectable()
export class RelojSistema implements RelojPort {
  ahora(): Date {
    return new Date();
  }
}

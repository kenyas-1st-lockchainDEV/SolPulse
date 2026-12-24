import {
  MemoryCorrelationMemberRepository,
  MemoryCorrelationRepository,
  MemoryEventRepository,
  MemoryIngestionRunRepository,
} from './memory';

const events = new MemoryEventRepository();
const members = new MemoryCorrelationMemberRepository();

export const memoryRepositories = {
  events,
  runs: new MemoryIngestionRunRepository(),
  correlations: new MemoryCorrelationRepository(events, members),
  members,
};

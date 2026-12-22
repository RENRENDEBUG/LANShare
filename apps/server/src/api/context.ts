import type { AppConfig } from '../config';
import type { TransfersRepository, ChunksRepository, SessionsRepository, PairTokensRepository } from '../database/repositories';
import type { DiscoveryManager } from '../discovery/discovery-manager';
import type { AuthService, LoggerLike } from '../security/auth';
import type { SettingsService } from '../settings';
import type { TransferService } from '../transfer/transfer-service';
import type { Hub } from '../websocket/hub';

export interface ApiContext {
  config: AppConfig;
  settings: SettingsService;
  auth: AuthService;
  transfers: TransferService;
  discovery: DiscoveryManager;
  hub: Hub;
  sessionsRepo: SessionsRepository;
  pairTokensRepo: PairTokensRepository;
  transfersRepo: TransfersRepository;
  chunksRepo: ChunksRepository;
  logger: LoggerLike;
}

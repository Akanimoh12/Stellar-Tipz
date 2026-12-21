import { Router } from 'express';
import { feeConfigRouter } from './fee.config.routes.js';
import { limitsConfigRouter } from './limits.config.routes.js';
import { pauseConfigRouter } from './pause.config.routes.js';
import { maintenanceConfigRouter } from './maintenance.config.routes.js';

export const adminConfigRouter = Router();

adminConfigRouter.use(feeConfigRouter);
adminConfigRouter.use(limitsConfigRouter);
adminConfigRouter.use(pauseConfigRouter);
adminConfigRouter.use(maintenanceConfigRouter);

export { feeConfigRouter, limitsConfigRouter, pauseConfigRouter, maintenanceConfigRouter };

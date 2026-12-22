import { isErrorTag, toProblemDetails } from 'faultline';
import { getUser, UserErrors } from './errors';
import { express, type ErrorRequestHandler, type Next, type Req, type RequestHandler, type Res } from './frameworks';

const app = express();
const users = express.Router();
const asyncHandler = (handler: RequestHandler): RequestHandler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

app.get('/plain/:id', async (req, res) => { res.json(await getUser(req.params.id!)); });
app.get('/next/:id', async (req, res, next) => {
  try { res.json(await getUser(req.params.id!)); } catch (error) { next(error); }
});
app.get('/then/:id', (req, res, next) => { getUser(req.params.id!).then((user) => res.json(user)).catch(next); });
app.get('/made', (_req, _res, next) => next(UserErrors.Banned()));
app.get('/caught/:id', async (req, res) => {
  try { res.json(await getUser(req.params.id!)); } catch { res.json(null); }
});
app.get('/handled/:id', async (req, res) => {
  try {
    res.json(await getUser(req.params.id!));
  } catch (error) {
    if (!isErrorTag(error, UserErrors.NotFound)) throw error;
    res.json(null);
  }
});
app.get('setting');

export async function showUser(req: Req, res: Res, _next: Next) {
  res.json(await getUser(req.params.id!));
}
users.route('/:id').get(asyncHandler(async (req, res) => { res.json(await getUser(req.params.id!)); })).post(showUser);
app.use('/users', users);
app.use('/admin', async (req, _res, next) => { await getUser(req.params.id!); next(); });

class Accounts {
  async show(req: Req, res: Res) { res.json(await getUser(req.params.id!)); }
}
const accounts = new Accounts();
const listAccounts = asyncHandler(async (_req, res) => { res.json(await getUser('1')); });
app.get('/accounts', listAccounts);
app.get('/accounts/:id', accounts.show.bind(accounts));

const logErrors: ErrorRequestHandler = (error, _req, _res, next) => { console.error(error); next(error); };
app.use(logErrors);
app.use((error: unknown, req: Req, res: Res, next: Next) => {
  if (res.headersSent) return next(error);
  const problem = toProblemDetails(error, { instance: req.path });
  res.status(problem.status).json(problem);
});

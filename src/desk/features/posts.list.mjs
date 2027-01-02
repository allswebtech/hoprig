// Posts: the names and shapes of its routes (features/registry.mjs). The owner's only.
const When = { kind: 'enum:daily|weekly', time: 'string:5', days: ['int'] };

export const RECORDS = {
  PostMedia: { id: 'id', name: 'string:200', type: 'string:60', size: 'int' },
  PostTarget: { account: 'id', body: 'text?', media: 'any?', state: 'enum:waiting|sending|posted|failed|missed', url: 'string:2000?', error: 'string:500?', atVendor: 'bool' },
  Post: { id: 'id', body: 'text', due: 'ms?', state: 'enum:draft|approved|done', hash: 'string:64', createdAt: 'ms', source: 'string:60?', media: ['PostMedia'], targets: ['PostTarget'] },
  PostAccount: {
    id: 'id', label: 'string:60', via: 'string:40', network: 'string:40', textMax: 'int', mediaMax: 'int', types: ['string:60'], maxBytes: 'int',
    textRequired: 'bool', mediaRequired: 'bool', keepsTime: 'bool',
  },
  PostSource: { id: 'string:24', name: 'string:60', url: 'string:2000', accounts: ['id'], when: When, ran: 'ms?', error: 'string:200?' },
  PostSourceIn: { id: 'string:24?', name: 'string:60', url: 'string:2000', accounts: ['id'], when: When },
  PostTargetIn: { account: 'id', body: 'text?', media: ['id'] },
  PostOffer: { external: 'ext', network: 'string:40', handle: 'string:200', added: 'bool' },
};

const owner = (name, method, path, body, answer) => ({ name, method, path, who: 'owner', body, answer });
const done = { ok: 'bool' };

export const ROUTES = [
  owner('posts', 'GET', '/api/posts', null, { posts: ['Post'], accounts: ['PostAccount'], slots: ['string:5'], sources: ['PostSource'] }),
  owner('posts-save', 'POST', '/api/posts/save', { id: 'id?', body: 'text', due: 'ms?', targets: ['PostTargetIn'] }, { post: 'Post' }),
  owner('posts-approve', 'POST', '/api/posts/:post/approve', { hash: 'string:64', now: 'bool' }, { post: 'Post' }),
  owner('posts-delete', 'POST', '/api/posts/:post/delete', {}, done),
  owner('posts-media-add', 'POST', '/api/posts/:post/media', { media: 'id?', name: 'string:200', type: 'string:60', data: 'html', offset: 'int', last: 'bool' }, { media: 'id', done: 'bool' }),
  owner('posts-media-remove', 'POST', '/api/posts/:post/media/:media/remove', {}, done),
  owner('posts-media', 'GET', '/api/posts/media/:media', null, 'bytes'),
  owner('posts-slots', 'POST', '/api/posts/slots', { slots: ['string:5'] }, done),
  owner('posts-sources', 'POST', '/api/posts/sources', { sources: ['PostSourceIn'] }, done),
  owner('posts-sources-run', 'POST', '/api/posts/sources/run', {}, { made: 'int' }),
  owner('posts-connect', 'POST', '/api/posts/connect', { key: 'string:300', add: ['ext'] }, { accounts: ['PostOffer'] }),
];

export const PAGES = [{ id: 'posts', module: 'posts', title: 'Posts', who: 'owner' }];

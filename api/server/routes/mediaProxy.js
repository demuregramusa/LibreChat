const express = require('express');
const { createMediaProxyHandlers } = require('@librechat/api');
const { requireJwtAuth } = require('../middleware');

const router = express.Router();
const handlers = createMediaProxyHandlers();

router.get('/health', handlers.health);
router.post('/generate', requireJwtAuth, handlers.generate);
router.post('/webhook', handlers.webhook);
router.get('/jobs/:jobId', requireJwtAuth, handlers.getJob);
router.get('/events/:jobId', requireJwtAuth, handlers.events);

module.exports = router;

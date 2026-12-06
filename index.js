require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { v2: cloudinary } = require('cloudinary');

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
});

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Prevent browser caching API responses (avoids 304 stale cache issues)
app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

// Routes
app.use('/api/poems', require('./routes/poems'));
app.use('/api/poets', require('./routes/poets'));
app.use('/api/users', require('./routes/users'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/quotes', require('./routes/quotes'));
app.use('/api/saved', require('./routes/saved'));
app.use('/api/visits', require('./routes/visits'));

app.use('/api/admin', require('./routes/admin'));

app.get('/api/health', (req, res) => {
    res.json({ status: 'Platform API running seamlessly.' });
});

// Serve frontend
app.use(express.static(path.join(__dirname, '../client/dist')));

// Catch-all route for SPA fallback
app.use((req, res) => {
    if (!req.path.startsWith('/api/')) {
        res.sendFile(path.join(__dirname, '../client/dist/index.html'));
    } else {
        res.status(404).json({ error: 'API route not found' });
    }
});

app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
});

// the app's own ffmpeg + ffprobe, sound only (ffmpeg/build.sh makes them). they run as separate programs
const path = require('path');
const dir = path.join(__dirname, '..', 'ffmpeg', process.platform === 'win32' ? 'win' : 'mac').replace('app.asar', 'app.asar.unpacked');
const exe = process.platform === 'win32' ? '.exe' : '';
module.exports = { FFMPEG: path.join(dir, 'ffmpeg' + exe), FFPROBE: path.join(dir, 'ffprobe' + exe) };

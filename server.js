const express = require('express');
const fs = require('fs').promises;
const path = require('path');
const { exec, spawn } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

require('dotenv').config();

const app = express();
const PORT = 3000;
const CONFIG_DIR = process.env.NGINX_CONFIG_DIR || '/etc/nginx';

// 中间件
app.use(express.json());
app.use(express.static('public')); // 前端静态文件

// 工具函数：执行命令
async function runCommand(command) {
    try {
        const { stdout, stderr } = await execPromise(command);
        return { success: true, output: stdout, error: stderr };
    } catch (error) {
        return { success: false, output: error.stdout, error: error.stderr };
    }
}

// 获取配置文件列表
app.get('/api/configs', async (req, res) => {
    try {
        const configs = await scanConfigFiles(CONFIG_DIR);
        res.json({ success: true, data: configs });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: `读取配置文件失败: ${error.message}` 
        });
    }
});

// 读取配置文件内容
app.get('/api/config/:filePath(*)', async (req, res) => {
    try {
        const filePath = path.join(CONFIG_DIR, req.params.filePath);
        
        // 安全检查：确保文件在配置目录内
        if (!filePath.startsWith(CONFIG_DIR)) {
            return res.status(403).json({ 
                success: false, 
                error: '无权访问该文件' 
            });
        }

        const content = await fs.readFile(filePath, 'utf8');
        res.json({ success: true, data: content });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: `读取文件失败: ${error.message}` 
        });
    }
});

// 保存配置文件
app.post('/api/config/:filePath(*)', async (req, res) => {
    try {
        const { content } = req.body;
        const filePath = path.join(CONFIG_DIR, req.params.filePath);
        
        // 安全检查
        if (!filePath.startsWith(CONFIG_DIR)) {
            return res.status(403).json({ 
                success: false, 
                error: '无权修改该文件' 
            });
        }

        // 确保目录存在
        const dir = path.dirname(filePath);
        await fs.mkdir(dir, { recursive: true });

        await fs.writeFile(filePath, content, 'utf8');
        res.json({ success: true, message: '配置文件保存成功' });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: `保存文件失败: ${error.message}` 
        });
    }
});

// 验证Nginx配置语法
app.post('/api/validate', async (req, res) => {
    try {
        const result = await runCommand('nginx -t');
        
        if (result.success) {
            res.json({ 
                success: true, 
                message: '配置语法验证通过',
                output: result.output
            });
        } else {
            res.json({ 
                success: false, 
                message: '配置语法验证失败',
                output: result.error
            });
        }
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: `验证配置失败: ${error.message}` 
        });
    }
});

// 重新加载Nginx配置
app.post('/api/reload', async (req, res) => {
    try {
        const result = await runCommand('nginx -s reload');
        
        if (result.success) {
            res.json({ 
                success: true, 
                message: 'Nginx配置重新加载成功',
                output: result.output
            });
        } else {
            res.json({ 
                success: false, 
                message: 'Nginx配置重新加载失败',
                output: result.error
            });
        }
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: `重新加载配置失败: ${error.message}` 
        });
    }
});

// 重启Nginx服务
app.post('/api/restart', async (req, res) => {
    try {
        const result = await runCommand('systemctl restart nginx');
        
        if (result.success) {
            res.json({ 
                success: true, 
                message: 'Nginx服务重启成功',
                output: result.output
            });
        } else {
            res.json({ 
                success: false, 
                message: 'Nginx服务重启失败',
                output: result.error
            });
        }
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: `重启服务失败: ${error.message}` 
        });
    }
});

// 获取Nginx状态
app.get('/api/status', async (req, res) => {
    try {
        const result = await runCommand('systemctl is-active nginx');
        
        res.json({ 
            success: true, 
            status: result.success ? 'active' : 'inactive',
            output: result.output
        });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: `获取状态失败: ${error.message}` 
        });
    }
});

// 获取Nginx版本信息
app.get('/api/version', async (req, res) => {
    try {
        const result = await runCommand('nginx -v');
        
        res.json({ 
            success: true, 
            version: result.error // nginx -v 输出到stderr
        });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: `获取版本失败: ${error.message}` 
        });
    }
});

// 扫描配置文件目录
async function scanConfigFiles(dir, baseDir = dir) {
    const items = await fs.readdir(dir, { withFileTypes: true });
    const result = [];
    
    for (const item of items) {
        const fullPath = path.join(dir, item.name);
        const relativePath = path.relative(baseDir, fullPath);
        
        if (item.isDirectory()) {
            // 递归扫描子目录
            const children = await scanConfigFiles(fullPath, baseDir);
            result.push({
                name: item.name,
                path: relativePath,
                type: 'directory',
                children: children
            });
        } else if (item.isFile() && isConfigFile(item.name)) {
            result.push({
                name: item.name,
                path: relativePath,
                type: 'file'
            });
        }
    }
    
    return result;
}

// 判断是否为配置文件
function isConfigFile(filename) {
    return filename.endsWith('.conf') || 
           filename === 'nginx.conf' || 
           filename === 'mime.types';
}

// 错误处理中间件
app.use((error, req, res, next) => {
    console.error('服务器错误:', error);
    res.status(500).json({ 
        success: false, 
        error: '服务器内部错误' 
    });
});

// 启动服务器
app.listen(PORT, () => {
    console.log(`Nginx配置管理服务运行在 http://localhost:${PORT}`);
    console.log(`配置文件目录: ${CONFIG_DIR}`);
});

module.exports = app;
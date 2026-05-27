const fs = require('fs');
const path = require('path');

const fontReplacements = {
  'fonts.sans': 'fonts.sans',
  'fonts.sansMedium': 'fonts.sansMedium',
  'fonts.sansMedium': 'fonts.sansMedium',
  'fonts.sansBold': 'fonts.sansBold'
};

const colorReplacements = {
  'colors.background': 'colors.background',
  'colors.card': 'colors.card',
  'colors.border': 'colors.border',
  'colors.primaryDark': 'colors.primaryDark',
  'colors.primaryLight': 'colors.primaryLight',
  'colors.primary': 'colors.primary',
  'colors.successLight': 'colors.successLight',
  'colors.success': 'colors.success',
  'colors.warningLight': 'colors.warningLight',
  'colors.warning': 'colors.warning',
  'colors.mutedForeground': 'colors.mutedForeground',
  'colors.faint': 'colors.faint',
  'colors.foreground': 'colors.foreground'
};

function walk(dir) {
  let results = [];
  const list = fs.readdirSync(dir);
  list.forEach(file => {
    file = path.join(dir, file);
    const stat = fs.statSync(file);
    if (stat && stat.isDirectory()) { 
      if (!file.includes('node_modules') && !file.includes('.expo') && !file.includes('.git') && !file.includes('android') && !file.includes('ios')) {
        results = results.concat(walk(file));
      }
    } else { 
      if (file.endsWith('.ts') || file.endsWith('.tsx') || file.endsWith('.js') || file.endsWith('.jsx')) {
        results.push(file);
      }
    }
  });
  return results;
}

const files = walk(__dirname);

files.forEach(file => {
  let content = fs.readFileSync(file, 'utf8');
  let changed = false;

  for (const [oldVal, newVal] of Object.entries(fontReplacements)) {
    const regex = new RegExp(oldVal.replace('.', '\\.'), 'g');
    if (regex.test(content)) {
      content = content.replace(regex, newVal);
      changed = true;
    }
  }

  for (const [oldVal, newVal] of Object.entries(colorReplacements)) {
    const regex = new RegExp(oldVal.replace('.', '\\.'), 'g');
    if (regex.test(content)) {
      content = content.replace(regex, newVal);
      changed = true;
    }
  }

  if (changed) {
    fs.writeFileSync(file, content, 'utf8');
    console.log(`Updated ${file}`);
  }
});

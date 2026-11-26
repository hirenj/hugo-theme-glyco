'use strict'

const { merge } = require('webpack-merge');
const createBaseConfig = require('./webpack.base.conf');

module.exports = function(options = {}) {
  return merge(createBaseConfig(options), {
    mode: 'development',
    devtool: 'eval-cheap-module-source-map',
  });
};

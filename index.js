'use strict';

const libQ = require('kew');

module.exports = ControllerTidal;

function ControllerTidal(context) {
  this.context = context;
  this.commandRouter = context.coreCommand;
  this.logger = context.logger;
  this.configManager = context.configManager;
}

ControllerTidal.prototype.onVolumioStart = function () {
  const configFile = this.commandRouter.pluginManager.getConfigurationFile(this.context, 'config.json');
  this.config = new (require('v-conf'))();
  this.config.loadFile(configFile);
  return libQ.resolve();
};

ControllerTidal.prototype.getConfigurationFiles = function () {
  return ['config.json'];
};

ControllerTidal.prototype.onStart = function () {
  return libQ.resolve();
};

ControllerTidal.prototype.onStop = function () {
  return libQ.resolve();
};

ControllerTidal.prototype.onRestart = function () {
  return libQ.resolve();
};

ControllerTidal.prototype.getUIConfig = function () {
  return libQ.resolve({ page: { label: 'Tidal' }, sections: [] });
};

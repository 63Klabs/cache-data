# TODO

## v1.4.2

- [x] Powertools integration never starts
  - 1-4-2-powertools-integration-never-starts-the-package
  - [gh issue #278](https://github.com/63Klabs/cache-data/issues/278)
- [x] X-Ray tracing turns off silently when aws-xray-sdk-core is not installed
  - [gh issue #289](https://github.com/63Klabs/cache-data/issues/289)
- [x] Powertools metrics: ColdStart is recorded only on the endpoint path
  - [gh issue #283](https://github.com/63Klabs/cache-data/issues/283)
- [ ] Powertools metrics: one EMF document is written per cache
  - [gh issue #282](https://github.com/63Klabs/cache-data/issues/282)
- [ ] Powertools Tracer: concurrent cache and endpoint operations
  - [gh issue #281](https://github.com/63Klabs/cache-data/issues/281)
- [ ] Remove the unused captureHttp() function and #XRayOn getter from AWS.classes.js
  - [gh issue #292](https://github.com/63Klabs/cache-data/issues/292)
- [ ] Update documentation to list the ssm resolve option.
## v1.4.3

- [ ] Generate JSON log formats when Lambda AWS_LAMBDA_LOG_FORMAT is set to json
  - [gh issue #260](https://github.com/63Klabs/cache-data/issues/260)

## v1.5.0

- [ ] v1.5.0: Add an OpenTelemetry tracing provider and deprecate direct X-Ray SDK tracing
  - [gh issue #290](https://github.com/63Klabs/cache-data/issues/290)

## v2.0.0

- [ ] v2.0.0: Remove direct X-Ray SDK tracing (breaking)
  - [gh issue #291](https://github.com/63Klabs/cache-data/issues/291)
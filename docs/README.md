# Cache-Data Documentation

A full implementation example and tutorial is provided as one of the Atlantis Application Starters available through the [Atlantis Tutorials repository](https://github.com/63klabs/atlantis-tutorials). (Atlantis is a collection of templates and deployment scripts to assist in starting and automating serverless deployments using AWS SAM and CloudFormation.)

## Documentation Sections

### Getting Started

- **[Quick-Start Implementation](./00-quick-start-implementation/README.md)** - Minimal setup instructions with default values to get started quickly with the cache-data package.

- **[Advanced Implementation for Web Service](./01-advanced-implementation-for-web-service/README.md)** - Comprehensive guide for setting up cache-data in a web service environment, covering request handling, routing, response patterns, and all configuration options.

- **[Example Implementation Templates](./00-example-implementation/README.md)** - Complete working examples including CloudFormation templates, handler code, configuration files, and deployment instructions.

### Features and API

- **[Features](./features/README.md)** - Detailed documentation for all package features including cache, endpoint, and tools modules with usage examples and API references.

### Observed AWS Behavior

- **[CloudFront and API Gateway Observations](./cloudfront-notes/README.md)** - Dated observations of how API Gateway and CloudFront treat `X-Forwarded-For`, `CloudFront-Viewer-Address`, and `identity.sourceIp` in front of a Lambda function, and the features of cache-data that depend on them.

### Optimization and Best Practices

- **[Lambda Optimization Best Practices](./lambda-optimization/README.md)** - AWS Lambda-specific optimization guidance including memory allocation recommendations, performance tips, and cold start best practices for cache-data.

### Technical Documentation

- **[Technical Documentation](./technical/in-memory-cache.md)** - Implementation details and architecture documentation for package maintainers, including in-memory cache technical specifications and maintenance guidelines.
- **[Live-Function Verification](./technical/live-verification.md)** - For maintainers: how to run the one-command live-function verifications against a throwaway Lambda function, and how to write a new one.
